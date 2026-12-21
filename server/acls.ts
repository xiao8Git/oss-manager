import { createHash, randomUUID } from 'node:crypto'
import type { AclChange, AclData, AclRef, AclSnapshot } from '../shared/acl'
import { changeError, publicWrite } from '../shared/acl'
import type { Args, Result } from '../shared/model'
import type { Profiles } from './profiles'
import { describeError, errorCode, type Store, UserError } from './store'

function aclError(e: unknown): UserError {
  if (e instanceof UserError) return e
  const code = errorCode(e)
  const err = e as { status?: number; statusCode?: number; $metadata?: { httpStatusCode?: number } } | null
  const status = err?.status || err?.statusCode || err?.$metadata?.httpStatusCode
  if (code === 'AccessControlListNotSupported') return new UserError('该桶已禁用 ACL，请在服务商控制台检查对象所有权设置。')
  if ([405, 501].includes(status ?? 0) || /NotImplemented|NotSupported|Unsupported|MethodNotAllowed/.test(code))
    return new UserError('服务端不支持该 ACL 操作，请核对存储类型和服务商权限管理方式。')
  if (status === 403 || /AccessDenied|Forbidden|PublicAccessBlock/.test(code))
    return new UserError('ACL 请求被拒绝，请检查读取或写入 ACL 的授权、公共访问阻止设置与桶策略。')
  if (/InvalidArgument|MalformedACLError|InvalidRequest|MalformedXML|InvalidAcl/i.test(code))
    return new UserError('服务端拒绝了 ACL 内容，请检查授权对象 ID、权限和该服务支持的预设。')
  return new UserError(describeError(e))
}

function entries(data: AclChange) {
  return (data.grants || []).map(g => JSON.stringify([g.kind, g.id, g.permission, !!g.delivered])).sort()
}
function matches(actual: AclData, change: AclChange) {
  if (change.mode !== 'custom') return actual.mode === change.mode
  return !!actual.delivered === !!change.delivered && JSON.stringify(entries(actual)) === JSON.stringify(entries(change))
}

// Only ACL-specific SDK operations are available here. In particular, changing
// permissions must never re-upload an object, copy it, or replace a bucket policy.
export class Acls {
  private pending = new Set<string>()
  private sessions = new WeakMap<Store, string>()
  constructor(private profiles: Profiles) {}

  private target(ref: AclRef) {
    return JSON.stringify([ref.profileId, ref.bucket, ref.scope, ref.scope === 'object' ? ref.key : null])
  }
  async read(ref: AclRef): Promise<AclSnapshot> {
    const store = this.profiles.access(ref, ref.scope === 'object' ? ref.key : undefined)
    const { profile } = this.profiles.session(ref.profileId)
    if (profile.provider === 'minio') throw new UserError('MinIO 以策略管理访问权限，不支持在此修改 ACL。不会改动桶策略。')
    if (!store.readAcl) throw new UserError('当前连接不支持 ACL。')
    let acl: AclData
    try { acl = await store.readAcl(ref) } catch (e) { throw aclError(e) }
    if (!acl.owner) throw new UserError('服务端未返回有效的 ACL 所有者，已停止操作。')
    // Editing a connection may retain its profile ID but replace its endpoint or
    // credentials. A confirmation from the previous client must not carry over.
    if (!this.sessions.has(store)) this.sessions.set(store, randomUUID())
    const revision = createHash('sha256').update(JSON.stringify([
      this.sessions.get(store), this.target(ref), acl.owner, acl.mode, acl.versionId, !!acl.delivered, entries(acl)
    ])).digest('hex')
    const locked = profile.readOnly ? '此连接已开启只读模式，只能查看 ACL。'
      : profile.prefix && ref.scope === 'bucket' ? '当前连接限定了起始目录，不能修改整个桶的 ACL。'
      : acl.locked
    return { ...acl, revision, locked }
  }

  async apply(ref: Args<'setAcl'>): Promise<Result<'setAcl'>> {
    const store = this.profiles.writable(ref, ref.scope === 'object' ? ref.key : undefined)
    const { profile } = this.profiles.session(ref.profileId)
    if (profile.prefix && ref.scope === 'bucket') throw new UserError('当前连接限定了起始目录，不能修改整个桶的 ACL。')
    if (!store.writeAcl) throw new UserError('当前连接不支持修改 ACL。')
    if (!ref.confirmed || (publicWrite(ref.change) && ref.confirmName !== ref.bucket)) {
      throw new UserError('请核对并输入完整桶名，确认高风险的公开写入授权。')
    }
    const target = this.target(ref)
    if (this.pending.has(target)) throw new UserError('此资源的 ACL 正在更新，请稍后重试。')
    this.pending.add(target)
    try {
      const current = await this.read(ref)
      if (current.locked) throw new UserError(current.locked)
      if (current.revision !== ref.revision || this.profiles.session(ref.profileId).store !== store)
        throw new UserError('ACL 或连接自打开后发生了变化，请刷新权限后重新确认。')
      const error = changeError(profile.provider, ref.scope, current.owner, ref.change)
      if (error) throw new UserError(error)
      if (matches(current, ref.change)) return { state: current }
      try { await store.writeAcl(ref, ref.change, current) } catch (e) { throw aclError(e) }
      // A successful PUT is not proof that a compatible gateway applied it.
      // Never retry a change just because the verification read failed.
      try {
        const state = await this.read(ref)
        if (matches(state, ref.change) && state.versionId === current.versionId && state.owner === current.owner) return { state }
        return { state, warning: '已提交 ACL，但服务端返回的权限或版本与预期不一致，请核对后再操作。' }
      } catch {
        return { warning: '已提交 ACL，暂时无法重新读取验证，请刷新权限核实结果。' }
      }
    } finally { this.pending.delete(target) }
  }
}
