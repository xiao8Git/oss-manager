import { createHash, randomUUID } from 'node:crypto'
import { lookup } from 'mime-types'
import { matchesAcl, type AclData } from '../shared/acl'
import { validContentType } from '../shared/content-type'
import type { Args, ItemRef, ObjectDetails, Result } from '../shared/model'
import type { Profiles } from './profiles'
import { contentTypeLock, sameProperties } from './providers/content-type'
import { describeError, errorCode, type Store, UserError } from './store'

const sessions = new WeakMap<Store, string>()
const changed = '对象、元数据或连接已变化，请刷新对象信息后重新确认。'
const sorted = (values: Record<string, string> = {}) => Object.keys(values).sort().map(key => [key, values[key]])

export async function inspectObject(profiles: Profiles, ref: ItemRef): Promise<ObjectDetails> {
  const store = profiles.access(ref, ref.key)
  const { profile } = profiles.session(ref.profileId)
  const file = await store.head(ref.bucket, ref.key)
  // Metadata-only changes often retain the original ETag. Bind confirmation
  // to the connection instance, target, metadata and version headers as well.
  if (!sessions.has(store)) sessions.set(store, randomUUID())
  const revision = createHash('sha256').update(JSON.stringify([
    sessions.get(store), ref.bucket, ref.key, file.etag, file.modified, file.size, file.contentType,
    file.storageClass, sorted(file.headers), file.metadataPrefix, sorted(file.metadata)
  ])).digest('hex')
  const type = lookup(ref.key)
  return {
    ...file, revision, suggestedType: type && validContentType(type) ? type : undefined,
    contentTypeLocked: profile.readOnly ? '此连接已开启只读模式。' : contentTypeLock(profile.provider, file)
  }
}

export async function updateContentType(profiles: Profiles, store: Store, input: Args<'setContentType'>): Promise<Result<'setContentType'>> {
  const { bucket, key, contentType } = input
  const provider = profiles.session(input.profileId).profile.provider
  const file = await inspectObject(profiles, input)
  if (file.revision !== input.revision) throw new UserError(changed)
  if (file.contentTypeLocked) throw new UserError(file.contentTypeLocked)
  if (file.headers?.['Content-Type'] === contentType) return { file }

  // A same-key copy creates a new object on most providers. Preserve the
  // original ACL on that request, never by a second, non-atomic ACL write.
  const target = { scope: 'object' as const, bucket, key }
  let acl: AclData | undefined
  if (provider !== 'local' && provider !== 'huawei' && provider !== 'minio') {
    if (!store.readAcl) throw new UserError('无法读取原对象 ACL，已停止修改。')
    try { acl = await store.readAcl(target) }
    catch (e) { throw new UserError('无法读取原对象 ACL，已停止修改。' + describeError(e)) }
    if (acl.locked && !(provider === 'aws' && acl.mode === 'private')) throw new UserError(acl.locked)
    const version = Object.entries(file.headers || {}).find(([key]) => key.endsWith('-version-id'))?.[1]
    if (acl.versionId && version && acl.versionId !== version) throw new UserError(changed)
  }
  if (profiles.writable(input, key) !== store) throw new UserError(changed)
  try { await store.setContentType(bucket, file, contentType, acl) }
  catch (e) {
    if (e instanceof UserError) throw e
    const err = e as { status?: number; statusCode?: number; $metadata?: { httpStatusCode?: number } }
    const status = err?.status || err?.statusCode || err?.$metadata?.httpStatusCode
    if (status === 412 || errorCode(e) === 'PreconditionFailed') throw new UserError(changed)
    if (status && status >= 400 && status < 500) throw e
    return { warning: '无法确认修改结果，请刷新对象信息核实后再操作。' + describeError(e) }
  }

  // Verification never resubmits a write, even if the service is eventually
  // consistent or the client lost permission to read the new version.
  try {
    if (profiles.access(input, key) !== store) throw new UserError(changed)
    const updated = await inspectObject(profiles, input)
    if (updated.headers?.['Content-Type'] !== contentType)
      return { file: updated, warning: '已提交修改，但服务端返回的内容类型与预期不一致。请刷新后核实。' }
    if (!sameProperties(file, updated))
      return { file: updated, warning: '已提交修改，但对象大小或其他元数据发生变化，请核对对象详情。' }
    if (acl && store.readAcl) {
      const actual = await store.readAcl(target)
      if (acl.owner !== actual.owner || !matchesAcl(actual, acl))
        return { file: updated, warning: '内容类型已更新，但对象权限与原权限不一致，请核对对象 ACL。' }
    }
    return { file: updated }
  } catch {
    return { warning: '已提交修改，暂时无法重新读取对象或权限。请刷新对象信息并核对 ACL。' }
  }
}
