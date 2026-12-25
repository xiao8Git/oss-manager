import { changeError, groupUri, type AclData } from '../../shared/acl'
import type { Details, ProviderKind } from '../../shared/model'
import { UserError } from '../store'

const retained = ['Cache-Control', 'Content-Disposition', 'Content-Encoding', 'Content-Language', 'Expires']
const vendor = (provider: ProviderKind) => provider === 'aliyun' ? 'x-oss-' : provider === 'tencent' ? 'x-cos-' : 'x-amz-'

export function contentTypeLock(provider: ProviderKind, file: Details): string | undefined {
  if (file.folder) return '文件夹不能修改内容类型。'
  if (provider === 'local') return
  const h = file.headers || {}
  if (Object.entries(h).some(([k, v]) => k.endsWith('-missing-meta') && v !== '0'))
    return '服务端未返回全部自定义元数据，无法保留原值。'
  if (Object.keys(file.metadata || {}).length && !file.metadataPrefix)
    return '无法确定自定义元数据的完整前缀，已停止修改。'
  const allowed = provider === 'huawei' ? ['x-obs-meta-', 'x-amz-meta-'] : [vendor(provider) + 'meta-']
  if (file.metadataPrefix && !allowed.includes(file.metadataPrefix))
    return '元数据前缀与连接协议不一致，无法安全复制。'
  if (!file.etag || !/^[\x21\x23-\x7e]+$/.test(file.etag) || file.etag === '*')
    return '服务端没有返回可用于条件更新的 ETag。'
  if (provider === 'huawei') return
  // OSS permits larger copies within a bucket if storage and encryption stay unchanged.
  if (provider !== 'aliyun' && file.size > 5 * 1024 ** 3)
    return '此对象超过单次服务端复制的 5 GB 限制，无法直接修改内容类型。'
  if (Object.keys(h).some(k => k.includes('-object-lock-')))
    return '对象启用了保留策略或合规锁，无法通过复制修改内容类型。'
  if (Object.entries(h).some(([k, v]) => k.endsWith('-server-side-encryption-customer-algorithm') ||
      (k.endsWith('-server-side-encryption') && v !== 'AES256')))
    return '无法在复制时完整保留当前的加密密钥设置，请使用服务商控制台。'
  const kind = h[vendor(provider) + 'object-type']
  if (kind && !/^(normal|multipart)$/i.test(kind)) return '该对象类型无法安全原位复制。'
}

// Build new request headers from known writable object fields only. HEAD's
// Content-Length, ETag, cookies and transport headers must not be replayed.
export function copyHeaders(provider: ProviderKind, file: Details, contentType: string, acl?: AclData) {
  const prefix = vendor(provider)
  const original = file.headers || {}
  const headers: Record<string, string> = { 'Content-Type': contentType }
  for (const key of [...retained, prefix + 'storage-class', prefix + 'website-redirect-location',
    prefix + 'server-side-encryption', ...(provider === 'ctyun' ? ['x-ctyun-data-location'] : [])]) {
    if (original[key] != null) headers[key] = original[key]
  }
  for (const [key, value] of Object.entries(file.metadata || {})) {
    headers[prefix + 'meta-' + key] = value
  }
  if (provider === 'minio') return headers
  if (!acl) throw new UserError('无法保留对象 ACL，已停止修改。')
  if (provider === 'aliyun') {
    headers['x-oss-object-acl'] = acl.mode
  } else if (acl.mode !== 'custom') {
    // A private S3 copy is private by default. Omit the ACL header so this
    // also works when ACLs are disabled under BucketOwnerEnforced.
    if (provider === 'tencent' || acl.mode !== 'private') headers[prefix + 'acl'] = acl.mode
  } else {
    const reason = changeError(provider, 'object', acl.owner, acl)
    if (reason) throw new UserError('无法保留自定义 ACL。' + reason)
    for (const g of acl.grants) {
      const key = prefix + 'grant-' + g.permission.toLowerCase().replaceAll('_', '-')
      let grantee = g.kind === 'group' ? 'uri="' + groupUri(provider, g.id) + '"' : 'id="' + g.id + '"'
      if (provider === 'tencent') {
        const uin = /^qcs::cam::uin\/(\d+):uin\/\1$/.exec(g.id)?.[1]
        if (!uin) throw new UserError('该 COS 授权无法通过复制接口原样保留，已停止修改。')
        grantee = 'id="' + uin + '"'
      }
      headers[key] = headers[key] ? headers[key] + ',' + grantee : grantee
    }
  }
  return headers
}

export function sameProperties(before: Details, after: Details) {
  const fields = (file: Details) => Object.entries(file.metadata || {}).sort(([a], [b]) => a.localeCompare(b))
  const headers = before.headers || {}
  return before.size === after.size && before.storageClass === after.storageClass &&
    JSON.stringify(fields(before)) === JSON.stringify(fields(after)) &&
    [...retained, ...Object.keys(headers).filter(k => /-(server-side-encryption|website-redirect-location|data-location)$/.test(k))]
      .every(key => headers[key] === after.headers?.[key])
}
