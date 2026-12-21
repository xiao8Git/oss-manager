import { aclModes, changeError, groupId, groupLabel, groupUri, permissions,
  type AclChange, type AclTarget, type Grant } from './acl'
import { readDocument, record } from './permission-json'
import type { ProviderKind } from './model'

export function aclJson(provider: ProviderKind, owner: string, change: AclChange) {
  if ((!change.grants?.length && change.mode !== 'custom') || change.mode === 'default') {
    return JSON.stringify({ ACL: change.mode }, null, 2)
  }
  return JSON.stringify({
    Owner: { ID: owner },
    Grants: (change.grants || []).map(g => ({
      Grantee: g.kind === 'user' ? { Type: 'CanonicalUser', ID: g.id } :
        { Type: 'Group', URI: Object.hasOwn(groupLabel, g.id) ? groupUri(provider, g.id) : g.id },
      Permission: g.permission, Delivered: g.delivered
    })),
    Delivered: change.delivered
  }, null, 2)
}

function fields(value: unknown, name: string, allowed: string[]) {
  const obj = record(value, name)
  const extra = Object.keys(obj).find(k => !allowed.includes(k))
  if (extra != null) throw new Error(name + ' 中包含不支持的字段 ' + extra.slice(0, 64) + '。')
  if (obj.DisplayName != null && typeof obj.DisplayName !== 'string') throw new Error(name + '.DisplayName 必须是字符串。')
  if ('Delivered' in obj && typeof obj.Delivered !== 'boolean') throw new Error(name + '.Delivered 必须是布尔值。')
  return obj
}

export function parseAclJson(provider: ProviderKind, scope: AclTarget['scope'], owner: string, text: string): AclChange {
  const doc = readDocument(text)
  if ('Statement' in doc || 'statement' in doc) throw new Error('这是桶策略，请在存储桶操作的“桶策略 JSON”中编辑。')
  let change: AclChange
  if ('ACL' in doc) {
    fields(doc, 'ACL 预设', ['ACL'])
    const mode = aclModes.find(m => m === doc.ACL && m !== 'custom')
    if (!mode) throw new Error('ACL 需要填写可用的预设名称。自定义授权请填写 Owner 和 Grants。')
    change = { mode }
  } else {
    if (provider === 'aliyun') throw new Error('阿里云 OSS 仅支持 ACL 预设，例如 {"ACL":"private"}。')
    fields(doc, 'ACL', ['Owner', 'Grants', 'Delivered'])
    const principal = fields(doc.Owner, 'Owner', ['ID', 'DisplayName'])
    if (principal.ID !== owner) throw new Error('Owner.ID 必须与当前所有者 ID 一致。')
    if (!Array.isArray(doc.Grants)) throw new Error('Grants 必须是授权条目数组。')
    if (doc.Grants.length > 100) throw new Error('单次最多设置 100 条授权。')
    const grants: Grant[] = doc.Grants.map((item, index) => {
      const label = '第 ' + (index + 1) + ' 条授权'
      const entry = fields(item, label, ['Grantee', 'Permission', 'Delivered'])
      const permission = permissions.find(p => p === entry.Permission)
      if (!permission) throw new Error(label + ' 的 Permission 无效。')
      const grantee = fields(entry.Grantee, label + '的 Grantee', ['ID', 'URI', 'Type', 'DisplayName'])
      const delivered = entry.Delivered as boolean | undefined
      const base = { permission, ...(delivered != null && { delivered }) }
      if (grantee.Type === 'CanonicalUser' && typeof grantee.ID === 'string' && !('URI' in grantee)) {
        return { ...base, kind: 'user', id: grantee.ID }
      }
      if (grantee.Type === 'Group' && typeof grantee.URI === 'string' && !('ID' in grantee)) {
        const id = groupId(provider, scope, grantee.URI)
        if (!id) throw new Error(label + ' 的用户组 URI 不适用于此服务或资源。')
        return { ...base, kind: 'group', id }
      }
      throw new Error(label + ' 需要 CanonicalUser 和 ID，或 Group 和 URI。')
    })
    change = { mode: 'custom', grants, ...('Delivered' in doc && { delivered: doc.Delivered as boolean }) }
  }
  const error = changeError(provider, scope, owner, change)
  if (error) throw new Error(error)
  return change
}
