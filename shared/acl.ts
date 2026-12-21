import type { ProviderKind } from './model'

export type AclTarget = { bucket: string } & ({ scope: 'bucket' } | { scope: 'object'; key: string })
export type AclRef = AclTarget & { profileId: string }
export const aclModes = ['private', 'default', 'public-read', 'public-read-write', 'authenticated-read', 'custom'] as const
export const permissions = ['READ', 'WRITE', 'READ_ACP', 'WRITE_ACP', 'FULL_CONTROL'] as const
export type AclMode = typeof aclModes[number]
export type Permission = typeof permissions[number]
export type Grant = { kind: 'user' | 'group'; id: string; permission: Permission; delivered?: boolean }
export type AclChange = { mode: AclMode; grants?: Grant[]; delivered?: boolean }
export type AclData = AclChange & {
  owner: string; grants: Grant[]; versionId?: string; locked?: string
}
export type AclSnapshot = AclData & { revision: string }
export const modeLabel: Record<AclMode, string> = {
  private: '私有', default: '继承上级权限', 'public-read': '公共读', 'public-read-write': '公共读写',
  'authenticated-read': '所有认证用户可读', custom: '自定义授权'
}
export const permissionLabel: Record<Permission, string> = {
  READ: '读取', WRITE: '写入', READ_ACP: '读取 ACL', WRITE_ACP: '写入 ACL', FULL_CONTROL: '完全控制'
}
export const groupLabel: Record<string, string> = {
  AllUsers: '所有人（含匿名用户）', AuthenticatedUsers: '所有认证用户', LogDelivery: '日志投递服务'
}

export function aclOptions(provider: ProviderKind, scope: AclTarget['scope']): AclMode[] {
  if (provider === 'minio' || provider === 'local') return []
  const options: AclMode[] = ['private', 'public-read']
  if (scope === 'bucket' || provider === 'aliyun') options.push('public-read-write')
  if (scope === 'object' && (provider === 'aliyun' || provider === 'tencent')) options.unshift('default')
  if (provider !== 'aliyun') {
    if (provider !== 'huawei') options.push('authenticated-read')
    options.push('custom')
  }
  return options
}
export function aclGroups(provider: ProviderKind, scope: AclTarget['scope']) {
  const groups = ['AllUsers']
  if (provider !== 'huawei') groups.push('AuthenticatedUsers')
  if (scope === 'bucket' && provider !== 'tencent') groups.push('LogDelivery')
  return groups
}
export function groupUri(provider: ProviderKind, id: string) {
  if (provider === 'huawei') return id
  if (provider === 'tencent') return 'http://cam.qcloud.com/groups/global/' + id
  return 'http://acs.amazonaws.com/groups/' + (id === 'LogDelivery' ? 's3/' : 'global/') + id
}
export function groupId(provider: ProviderKind, scope: AclTarget['scope'], uri: string) {
  return aclGroups(provider, scope).find(name => groupUri(provider, name) === uri ||
    (provider === 'huawei' && (groupUri('s3', name) === uri || (name === 'AllUsers' && uri === 'Everyone'))))
}
export function aclEntries(data: AclChange) {
  return (data.grants || []).map(g => JSON.stringify([g.kind, g.id, g.permission, !!g.delivered])).sort()
}
export function matchesAcl(actual: AclData, change: AclChange) {
  if (change.mode !== 'custom') return actual.mode === change.mode
  return !!actual.delivered === !!change.delivered && JSON.stringify(aclEntries(actual)) === JSON.stringify(aclEntries(change))
}
export const isOwner = (g: Grant, owner: string) => g.kind === 'user' && g.id === owner
export const ownerGrant = (id: string): Grant => ({ kind: 'user', id, permission: 'FULL_CONTROL' })
export function publicWrite(change: AclChange) {
  return change.mode === 'public-read-write' || !!change.grants?.some(g => g.kind === 'group' &&
    g.id !== 'LogDelivery' && ['FULL_CONTROL', 'WRITE', 'WRITE_ACP'].includes(g.permission))
}
export function publicRead(change: AclChange) {
  return change.mode === 'public-read' || change.mode === 'authenticated-read' ||
    !!change.grants?.some(g => g.kind === 'group' && g.id !== 'LogDelivery')
}

// Custom ACL writes replace the entire list. Never infer a preset for additional
// principals, an unfamiliar combination, or grants with inheritance enabled.
export function inferMode(provider: ProviderKind, scope: AclTarget['scope'], owner: string, grants: Grant[], delivered?: boolean): AclMode {
  if (delivered || grants.some(g => g.delivered) || !grants.some(g => isOwner(g, owner) && g.permission === 'FULL_CONTROL')) return 'custom'
  const rest = grants.filter(g => !isOwner(g, owner) || g.permission !== 'FULL_CONTROL')
  if (!rest.length) return 'private'
  if (rest.length === 1 && rest[0].kind === 'group' && rest[0].id === 'AuthenticatedUsers' && rest[0].permission === 'READ') return 'authenticated-read'
  if (!rest.every(g => g.kind === 'group' && g.id === 'AllUsers')) return 'custom'
  const rights = rest.map(g => g.permission).sort().join(',')
  if (rights === 'READ') return 'public-read'
  // COS public-read-write confers FULL_CONTROL, while S3 grants READ and WRITE.
  if (scope === 'bucket' && rights === (provider === 'tencent' ? 'FULL_CONTROL' : 'READ,WRITE')) return 'public-read-write'
  return 'custom'
}

export function accountError(provider: ProviderKind, id: string) {
  if (!/^[A-Za-z0-9_:.\/-]{1,256}$/.test(id)) return '请输入有效的授权账号 ID。'
  if (provider === 'tencent' && !/^qcs::cam::uin\/\d+:uin\/\d+$/.test(id)) return '请输入完整的腾讯云账号 ID，格式为 qcs::cam::uin/主账号:uin/授权账号。'
  if (provider === 'aws' && !/^[0-9a-f]{64}$/i.test(id)) return 'AWS S3 需要 64 位十六进制规范用户 ID。'
  return ''
}

export function changeError(provider: ProviderKind, scope: AclTarget['scope'], owner: string, change: AclChange) {
  const { mode, grants, delivered } = change
  if (!aclOptions(provider, scope).includes(mode)) return '当前服务不支持该 ACL 选项。'
  if (mode !== 'custom') return grants || delivered != null ? '预设 ACL 不可同时指定授权条目。' : ''
  if (delivered != null && (provider !== 'huawei' || scope !== 'object')) return '当前服务不支持对象 ACL 继承。'
  if (!grants?.some(g => isOwner(g, owner) && g.permission === 'FULL_CONTROL')) return '必须保留所有者的完全控制权限。'
  if (grants.length > 100) return '单次最多设置 100 条授权。'
  const unique = new Set<string>()
  for (const g of grants) {
    if (!permissions.includes(g.permission) || (scope === 'object' && g.permission === 'WRITE')) return '该资源不支持所选权限。'
    if (g.delivered != null && (provider !== 'huawei' || scope !== 'bucket')) return '当前服务不支持授权条目继承。'
    if (g.kind === 'group') {
      if (!aclGroups(provider, scope).includes(g.id)) return '包含不支持的用户组，请到服务商控制台核对。'
    } else {
      const invalid = accountError(provider, g.id)
      if (invalid) return invalid
    }
    const tag = [g.kind, g.id, g.permission].join('|')
    if (unique.has(tag)) return '同一授权对象的权限不能重复。'
    unique.add(tag)
  }
  return ''
}
