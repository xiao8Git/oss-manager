import { aclGroups, inferMode, permissions, type AclData, type AclTarget, type Grant } from '../../shared/acl'
import type { ProviderKind } from '../../shared/model'
import { isTrue, UserError } from '../store'

export type NativeGrant = {
  Grantee?: { ID?: string; URI?: string; EmailAddress?: string; Type?: string }
  Permission?: string; Delivered?: boolean | string
}
export function groupUri(provider: ProviderKind, id: string) {
  if (provider === 'huawei') return id
  if (provider === 'tencent') return 'http://cam.qcloud.com/groups/global/' + id
  return 'http://acs.amazonaws.com/groups/' + (id === 'LogDelivery' ? 's3/' : 'global/') + id
}
export function grantAcl(provider: ProviderKind, target: AclTarget, data: {
  Owner?: { ID?: string }; Grants?: NativeGrant[]; Delivered?: string | boolean; VersionId?: string
}): AclData {
  const owner = data.Owner?.ID || ''
  if (!owner || !Array.isArray(data.Grants)) throw new UserError('服务端没有返回完整的 ACL，请检查服务兼容性。')
  const delivered = data.Delivered == null ? undefined : isTrue(data.Delivered)
  let locked: string | undefined
  const grants: Grant[] = data.Grants.map(entry => {
    const permission = permissions.find(p => p === entry.Permission)
    const grantee = entry.Grantee
    if (!permission || !grantee || (!grantee.ID && !grantee.URI && !grantee.EmailAddress)) {
      throw new UserError('服务端返回的 ACL 含有无法识别的条目，为避免丢失授权已停止操作。')
    }
    const anyone = provider === 'tencent' && grantee.ID === 'qcs::cam::anyone:anyone'
    const group = !!grantee.URI || anyone
    let id = grantee.ID || grantee.EmailAddress || ''
    if (group) {
      const uri = grantee.URI || ''
      const known = aclGroups(provider, target.scope).find(name => groupUri(provider, name) === uri ||
        (provider === 'huawei' && (groupUri('s3', name) === uri || (name === 'AllUsers' && uri === 'Everyone'))))
      id = anyone ? 'AllUsers' : known || uri
      if (!known && !anyone) locked = '包含不支持的用户组，请在服务商控制台修改，避免丢失原有授权。'
    }
    if (grantee.EmailAddress) locked = '包含邮箱授权，请到服务商控制台核对后修改。'
    return {
      kind: group ? 'group' : 'user', id, permission,
      ...(entry.Delivered != null && { delivered: isTrue(entry.Delivered) })
    }
  })
  return { owner, grants, mode: inferMode(provider, target.scope, owner, grants, delivered), delivered, versionId: data.VersionId, locked }
}
