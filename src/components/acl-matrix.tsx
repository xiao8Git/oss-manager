import { useRef, useState } from 'react'
import { LockKeyhole, Plus, Trash2, UserRound, UsersRound } from 'lucide-react'
import {
  accountError, aclGroups, groupLabel, isOwner, ownerGrant, permissionLabel,
  type AclMode, type AclTarget, type Grant, type Permission
} from '../../shared/acl'
import type { ProviderKind } from '../../shared/model'
import { Btn, CheckBox, IconButton, Notice } from './ui'

type Principal = Pick<Grant, 'id' | 'kind'>
const label = (who: Principal, owner: string) => who.kind === 'group' ?
  (Object.hasOwn(groupLabel, who.id) ? groupLabel[who.id] : who.id) : who.id === owner ? '所有者' : who.id

export function presetGrants(provider: ProviderKind, owner: string, mode: AclMode): Grant[] {
  const list: Grant[] = [ownerGrant(owner)]
  const group = (permission: Permission, id = 'AllUsers') => list.push({ kind: 'group', id, permission })
  if (mode === 'public-read') group('READ')
  if (mode === 'authenticated-read') group('READ', 'AuthenticatedUsers')
  if (mode === 'public-read-write') {
    if (provider === 'tencent') group('FULL_CONTROL')
    else { group('READ'); group('WRITE') }
  }
  return list
}

export function AclMatrix({ provider, scope, owner, grants, update }: {
  provider: ProviderKind; scope: AclTarget['scope']; owner: string; grants: Grant[]; update?: (value: Grant[]) => void
}) {
  const [account, setAccount] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<string[]>([])
  const container = useRef<HTMLDivElement>(null)
  const hint = provider === 'tencent' ? 'qcs::cam::uin/主账号:uin/授权账号' :
    provider === 'aws' ? '规范用户 ID（Canonical ID）' : '授权账号 ID'
  const columns: Permission[] = ['FULL_CONTROL', 'READ', ...(scope === 'bucket' ? ['WRITE' as const] : []), 'READ_ACP', 'WRITE_ACP']
  const permissionText = (p: Permission) => p === 'READ' && scope === 'bucket' ? '列举' : permissionLabel[p]
  const rows: Principal[] = [{ kind: 'user', id: owner }]
  for (const id of aclGroups(provider, scope)) rows.push({ kind: 'group', id })
  for (const grant of grants) {
    if (!rows.some(w => w.kind === grant.kind && w.id === grant.id)) rows.push(grant)
  }
  for (const id of pending) if (!rows.some(w => w.kind === 'user' && w.id === id)) rows.push({ kind: 'user', id })
  function add() {
    const id = account.trim()
    if (rows.some(g => g.kind === 'user' && g.id === id)) return setError('此账号已在权限表中，请直接勾选权限。')
    const invalid = accountError(provider, id)
    if (invalid) return setError(invalid)
    if (grants.length >= 100 || pending.length >= 100) return setError('单次最多设置 100 条授权。')
    // A new account is only a row. No permission is granted until checked.
    setPending([...pending, id]); setAccount(''); setError('')
    requestAnimationFrame(() => container.current?.querySelector('tbody tr:last-child')?.scrollIntoView({ block: 'nearest' }))
  }
  return <div className="grant-editor">
    <div className="matrix-scroll" ref={container}>
      <table className="acl-matrix" data-scope={scope} aria-label="授权权限表">
        <thead><tr><th scope="col">授权对象</th>{columns.map(p => <th key={p} scope="col" title={p}>{permissionText(p)}</th>)}
          {update && <th scope="col" aria-label="操作"/>}</tr></thead>
        <tbody>{rows.map(who => {
          const name = label(who, owner)
          const group = who.kind === 'group'
          const locked = !group && who.id === owner
          const Icon = locked ? LockKeyhole : group ? UsersRound : UserRound
          const own = (g: Grant) => who.kind === g.kind && who.id === g.id
          const rights = grants.filter(own)
          const full = rights.some(g => g.permission === 'FULL_CONTROL')
          return <tr key={who.kind + ':' + who.id}>
            <th scope="row"><span title={who.id}><Icon size={15}/><span>{name}</span></span></th>
            {columns.map(permission => {
              const existing = rights.find(g => g.permission === permission)
              const disabled = !update || (locked && permission === 'FULL_CONTROL' && !!existing) ||
                (!existing && (full || grants.length >= 100))
              return <td key={permission}><label title={permission}>
                <input type="checkbox" aria-label={name + ' · ' + permissionText(permission)}
                  checked={!!existing} disabled={disabled} onChange={() => {
                    if (!group && !locked && existing && rights.length === 1 && !pending.includes(who.id))
                      setPending([...pending, who.id])
                    update?.(existing ? grants.filter(g => g !== existing) : [...grants, { kind: who.kind, id: who.id, permission }])
                  }}/>
                <span>{permissionText(permission)}</span>
              </label></td>
            })}
            {update && <td className="acl-remove">{!group && !locked && <IconButton label={'移除授权 ' + who.id} size={15} icon={Trash2}
              onClick={() => {
                setPending(pending.filter(id => id !== who.id))
                if (rights.length) update(grants.filter(g => !own(g)))
              }}/>}</td>}
          </tr>
        })}</tbody>
      </table>
    </div>
    {update && <div className="acl-add">
      <input aria-label="授权账号 ID" value={account} placeholder={hint} maxLength={256} autoComplete="off" spellCheck={false}
        onChange={e => { setAccount(e.target.value); setError('') }}
        onKeyDown={e => { if (e.key === 'Enter' && account.trim() && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }}/>
      <Btn tone="flat" icon={Plus} onClick={add} disabled={!account.trim() || grants.length >= 100 || pending.length >= 100}>添加授权</Btn>
    </div>}
    {pending.some(id => !grants.some(g => g.kind === 'user' && g.id === id)) &&
      <small>请在权限表中勾选需要的权限。未勾选权限的账号不会写入 ACL。</small>}
    {error && <Notice tone="error">{error}</Notice>}
    {provider === 'huawei' && scope === 'bucket' && !!grants.length && <div className="acl-inherit">
      <small>将勾选的授权传递给继承桶 ACL 的对象</small>
      {grants.map((g, i) => <CheckBox key={i} checked={!!g.delivered} disabled={!update}
        onChange={e => update?.(grants.map(row => row === g ? { ...g, delivered: e.target.checked } : row))}>
        {isOwner(g, owner) ? '所有者' : label(g, owner)} · {permissionText(g.permission)}
      </CheckBox>)}
    </div>}
  </div>
}
