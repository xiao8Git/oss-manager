import { createHash, randomUUID } from 'node:crypto'
import type { Args, LocationRef, Result } from '../shared/model'
import { parsePolicy, policyKey, type PolicySnapshot } from '../shared/policy'
import { checked, readDocument } from '../shared/permission-json'
import type { Profiles } from './profiles'
import { describeError, errorCode, type Store, UserError } from './store'

function httpStatus(e: unknown) {
  const err = e as { status?: number; statusCode?: number; $metadata?: { httpStatusCode?: number } } | null
  return err?.status || err?.statusCode || err?.$metadata?.httpStatusCode
}

function policyError(e: unknown) {
  if (e instanceof UserError) return e
  const code = errorCode(e)
  const status = httpStatus(e)
  if (status === 403 || /AccessDenied|Forbidden/.test(code))
    return new UserError('桶策略请求被拒绝，请检查账号授权和阻止公共访问设置。')
  if (status === 405 || status === 501 || /NotImplemented|NotSupported|MethodNotAllowed/.test(code))
    return new UserError('服务端不支持此桶策略操作，请在服务商控制台核对。')
  if (status === 400 || /MalformedPolicy|InvalidPolicy/.test(code))
    return new UserError('服务端拒绝了桶策略，请核对授权对象、操作、资源、条件和该服务的策略语法。')
  return new UserError(describeError(e))
}

// A bucket policy is an independent document. No object API or ACL mutation
// may be used here, even when the provider lacks a policy API.
export class Policies {
  private pending = new Set<string>()
  private sessions = new WeakMap<Store, string>()
  constructor(private profiles: Profiles) {}

  async read(ref: LocationRef): Promise<PolicySnapshot> {
    const store = this.profiles.access(ref)
    if (!store.readPolicy) throw new UserError('当前连接不支持桶策略。')
    const { profile } = this.profiles.session(ref.profileId)
    let text: string | null = null
    try {
      const raw = await store.readPolicy(ref.bucket)
      const result = checked(() => readDocument(raw))
      if (!result.data || !('Statement' in result.data || 'statement' in result.data))
        throw new UserError('服务端未返回可识别的桶策略，已停止编辑以免覆盖已有授权。')
      text = JSON.stringify(result.data, null, 2)
    } catch (e) {
      // A generic 404 can indicate the wrong endpoint or a missing bucket.
      // Only an explicit missing-policy response permits creation.
      if (httpStatus(e) !== 404 || !['NoSuchBucketPolicy', 'NoSuchPolicy'].includes(errorCode(e))) throw policyError(e)
    }
    if (!this.sessions.has(store)) this.sessions.set(store, randomUUID())
    const revision = createHash('sha256').update(JSON.stringify([
      this.sessions.get(store), ref.profileId, ref.bucket, policyKey(text)
    ])).digest('hex')
    const locked = profile.readOnly ? '此连接已开启只读模式，只能查看桶策略。' :
      profile.prefix ? '当前连接限定了起始目录，不能修改整个桶的策略。' : undefined
    return { text, revision, locked }
  }

  async apply(ref: Args<'setPolicy'>): Promise<Result<'setPolicy'>> {
    const store = this.profiles.writable(ref)
    const { profile } = this.profiles.session(ref.profileId)
    if (profile.prefix) throw new UserError('当前连接限定了起始目录，不能修改整个桶的策略。')
    if (!ref.confirmed || ref.confirmName !== ref.bucket) throw new UserError('请输入完整桶名确认桶策略变更。')
    if (!store.writePolicy || !store.deletePolicy) throw new UserError('当前连接不支持修改桶策略。')
    const desired = checked(() => ref.operation === 'put' ? parsePolicy(ref.text, profile.provider, ref.bucket).compact : null)
    if (desired.data === undefined) throw new UserError(desired.error)
    const key = JSON.stringify([ref.profileId, ref.bucket])
    if (this.pending.has(key)) throw new UserError('该桶的策略正在更新，请稍后重试。')
    this.pending.add(key)
    try {
      const current = await this.read(ref)
      if (current.locked) throw new UserError(current.locked)
      if (current.revision !== ref.revision || this.profiles.session(ref.profileId).store !== store)
        throw new UserError('桶策略或连接已发生变化，请刷新后重新确认。')
      const expected = policyKey(desired.data)
      if (policyKey(current.text) === expected) return { state: current }
      try {
        if (desired.data === null) await store.deletePolicy(ref.bucket)
        else await store.writePolicy(ref.bucket, desired.data)
      } catch (e) { throw policyError(e) }
      try {
        const state = await this.read(ref)
        if (policyKey(state.text) === expected) return { state }
        return { state, warning: '已提交桶策略，但回读结果与预期不一致，请核对后再操作。' }
      } catch {
        return { warning: '已提交桶策略，暂时无法回读验证，请刷新策略核实结果。' }
      }
    } finally { this.pending.delete(key) }
  }
}
