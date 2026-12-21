import { useEffect, useState } from 'react'
import { ArrowRight, LockKeyhole, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import {
  aclGroups, aclOptions, changeError, groupLabel, isOwner, modeLabel, ownerGrant,
  permissionLabel, permissions, publicRead, publicWrite,
  type AclChange, type AclMode, type AclRef, type AclSnapshot, type Grant, type Permission
} from '../../shared/acl'
import type { Profile } from '../../shared/model'
import { providers } from '../../shared/providers'
import { call, message } from '../api'
import { Btn, CheckBox, Field, IconButton, Modal, Notice, Spinner } from './ui'

type Props = { profile: Profile; target: AclRef; close: () => void }
type RuleProps = Pick<Props, 'profile' | 'target'> & { owner: string; grants: Grant[] }

function GrantList({ grants, owner }: Pick<RuleProps, 'grants' | 'owner'>) {
  if (!grants.length) return null
  return <div className="acl-list">
    {grants.map((g, i) => <div key={i}>
      <span>{isOwner(g, owner) ? '所有者' : g.kind === 'group' && Object.hasOwn(groupLabel, g.id) ? groupLabel[g.id] : g.id}</span>
      <span>{permissionLabel[g.permission]}{g.delivered && ' · 传递给对象'}</span>
    </div>)}
  </div>
}

function GrantEditor({ grants, owner, target, profile, update }: RuleProps & { update: (value: Grant[]) => void }) {
  const groups = aclGroups(profile.provider, target.scope)
  const obs = profile.provider === 'huawei' && target.scope === 'bucket'
  const ownerRow = grants.findIndex(g => isOwner(g, owner) && g.permission === 'FULL_CONTROL')
  const hint = profile.provider === 'tencent' ? 'qcs::cam::uin/主账号:uin/授权账号' :
    profile.provider === 'aws' ? '规范用户 ID（Canonical ID）' : '授权账号 ID'
  const set = (index: number, patch: Partial<Grant>) => update(grants.map((g, i) => i === index ? { ...g, ...patch } : g))
  return <div className="grant-editor">
    <div className="domain-heading"><b>授权条目 · {grants.length}</b>
      <Btn tone="link" icon={Plus} disabled={grants.length >= 100}
        onClick={() => update([...grants, { kind: 'user', id: '', permission: 'READ' }])}>添加授权</Btn>
    </div>
    {grants.map((g, i) => {
      const locked = i === ownerRow
      return <div className="grant-row" key={i}>
        {locked ? <div className="grant-owner"><LockKeyhole size={14}/>所有者<span className="spacer"/>完全控制</div> : <>
          <select aria-label={'授权对象类型 ' + (i + 1)} value={g.kind === 'user' ? 'user' : g.id} onChange={e => {
            const v = e.target.value
            set(i, v === 'user' ? { kind: 'user', id: '' } : { kind: 'group', id: v })
          }}>
            <option value="user">指定账号</option>
            {groups.map(id => <option key={id} value={id}>{groupLabel[id]}</option>)}
          </select>
          {g.kind === 'user' ? <input aria-label={'授权账号 ID ' + (i + 1)} value={g.id} spellCheck={false} autoComplete="off"
            placeholder={hint} maxLength={256} onChange={e => set(i, { id: e.target.value.trim() })}/> :
            <small className="grant-group">{g.id}</small>}
          <select aria-label={'授权权限 ' + (i + 1)} value={g.permission}
            onChange={e => set(i, { permission: e.target.value as Permission })}>
            {permissions.filter(p => p !== 'WRITE' || target.scope === 'bucket')
              .map(p => <option value={p} key={p}>{permissionLabel[p]}</option>)}
          </select>
          <IconButton icon={Trash2} label={'移除授权 ' + (i + 1)} onClick={() => update(grants.filter((_, j) => j !== i))}/>
        </>}
        {obs && <CheckBox checked={!!g.delivered} onChange={e => set(i, { delivered: e.target.checked })}>传递给继承桶 ACL 的对象</CheckBox>}
      </div>
    })}
  </div>
}

function Impact({ target, profile, change, owner }: Pick<Props, 'target' | 'profile'> & { change: AclChange; owner: string }) {
  const bucket = target.scope === 'bucket'
  if (publicWrite(change)) return <Notice tone="error">高风险授权。{bucket
    ? '大量用户可能获得上传、覆盖、删除对象或修改访问权限的能力，可能造成数据丢失和费用。'
    : '大量用户可能获得写入对象或修改访问权限的能力。'}请确认确实需要此权限。</Notice>
  if (publicRead(change)) return <Notice tone="warn">{change.mode === 'authenticated-read'
    ? '认证用户包括其他账号的用户，并不限于当前账号。'
    : bucket && profile.provider !== 'aliyun'
      ? '用户组可能获得列举桶内对象或读取授权信息的权限，具体范围取决于服务商。'
      : '公开授权可能让其他人读取数据或权限信息。临时分享文件可以使用签名地址。'}</Notice>
  if (change.mode === 'default' || change.delivered) return <Notice tone="warn">上级授权可能允许他人读取该对象，请先核对所在桶的权限。</Notice>
  if (change.grants?.some(g => ['FULL_CONTROL', 'WRITE_ACP'].includes(g.permission) && !isOwner(g, owner))) {
    return <small>具有完全控制或写入 ACL 权限的账号可以重新分配访问权限。</small>
  }
  return null
}

export function AclDialog({ target, profile, close }: Props) {
  const bucket = target.scope === 'bucket'
  const [state, setState] = useState<AclSnapshot>()
  const [mode, setMode] = useState<AclMode>('private')
  const [grants, setGrants] = useState<Grant[]>([])
  const [delivered, setDelivered] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [alert, setAlert] = useState('')
  const [success, setSuccess] = useState(false)
  const provider = profile.provider
  function populate(data?: AclSnapshot) {
    setState(data)
    setMode(data?.mode || 'private')
    setDelivered(!!data?.delivered)
    const list = data?.grants || []
    const hasOwner = data && list.some(g => isOwner(g, data.owner) && g.permission === 'FULL_CONTROL')
    setGrants(!data || hasOwner ? list : [ownerGrant(data.owner), ...list])
    setReview(false)
    setName('')
  }
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(''); setAlert(''); setSuccess(false)
    populate()
    call('getAcl', target, controller.signal).then(
      data => { if (!controller.signal.aborted) populate(data) },
      e => { if (!controller.signal.aborted) setError(message(e)) }
    ).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [revision, target.profileId, target.bucket, target.scope, target.scope === 'object' ? target.key : ''])
  const custom = mode === 'custom'
  const change: AclChange = custom ? {
    mode, grants, ...(provider === 'huawei' && !bucket && { delivered })
  } : { mode }
  const highRisk = publicWrite(change)
  const invalid = state && changeError(provider, target.scope, state.owner, change)
  const changed = state && (mode !== state.mode || (custom && (JSON.stringify(grants) !== JSON.stringify(state.grants) ||
    delivered !== !!state.delivered)))
  const editable = state && !state.locked && !profile.readOnly
  function editing() { setSuccess(false); setError(''); setAlert(''); setName('') }
  async function submit() {
    if (!state || !editable || !changed || invalid || !review || busy || (highRisk && name !== target.bucket)) return
    setBusy(true)
    setError('')
    try {
      const result = await call('setAcl', {
        ...target, revision: state.revision, confirmed: true, change, ...(highRisk && { confirmName: name })
      })
      populate(result.state)
      setAlert(result.warning || '')
      setSuccess(!result.warning)
    } catch (e) {
      setError(message(e))
      setReview(false)
      setName('')
    } finally { setBusy(false) }
  }

  return <Modal title={review ? '确认修改 ACL' : bucket ? '桶 ACL' : '对象 ACL'} onClose={close} width={656} busy={busy}
    className="acl-dialog" footer={<>
      {error && <Notice tone="error">{error}</Notice>}
      {alert && <Notice tone="warn">{alert}</Notice>}
      {success && <Notice tone="success">ACL 已更新并回读确认。</Notice>}
      {!review && provider !== 'minio' && <Btn icon={RefreshCw} tone="quiet" disabled={loading}
        onClick={() => setRevision(n => n + 1)}>刷新权限</Btn>}
      <span className="spacer"/>
      <Btn disabled={busy} onClick={review ? () => { setReview(false); setName('') } : close}>{review ? '返回编辑' : '关闭'}</Btn>
      {editable && (review ?
        <Btn type="button" tone={highRisk || publicRead(change) ? 'danger' : 'primary'} disabled={busy || (highRisk && name !== target.bucket)}
          onClick={submit}>{busy ? '提交中…' : '确认修改'}</Btn> :
        <Btn tone="primary" disabled={!changed || !!invalid} onClick={() => { editing(); setReview(true) }}>检查变更</Btn>)}
    </>}>
    <div className="stack" key={review ? 'review' : 'edit'}>
      <div className="access-target"><ShieldCheck size={18}/><strong>{bucket ? target.bucket : target.bucket + '/' + target.key}</strong>
        <small>{bucket ? '整个存储桶' : '仅此对象'} · {providers[provider].product}</small></div>
      {loading && <Spinner label="正在读取 ACL…"/>}
      {state && <>
        <dl className="details acl-details">
          <dt>所有者 ID</dt><dd>{state.owner}</dd>
          {state.versionId && <><dt>对象版本</dt><dd>{state.versionId}</dd></>}
          <dt>当前 ACL</dt><dd>{modeLabel[state.mode]}{state.delivered && ' · 继承桶 ACL'}</dd>
        </dl>
        {(!custom || review || !editable) && <GrantList owner={state.owner} grants={state.grants}/>}
        {state.locked && <Notice>{state.locked}</Notice>}
        {editable && !review && <>
          <Field label="访问权限"><select aria-label="访问权限" value={mode} onChange={e => { editing(); setMode(e.target.value as AclMode) }}>
            {aclOptions(provider, target.scope).map(value => <option key={value} value={value}>{modeLabel[value]} · {value}</option>)}
          </select></Field>
          {custom && <GrantEditor {...{ target, profile, grants, owner: state.owner }} update={list => { editing(); setGrants(list) }}/>}
          {custom && provider === 'huawei' && !bucket && <CheckBox checked={delivered}
            onChange={e => { editing(); setDelivered(e.target.checked) }}>同时继承桶 ACL</CheckBox>}
          {invalid && <Notice tone="error">{invalid}</Notice>}
        </>}
        {review && <>
          <div className="acl-change"><b>{modeLabel[state.mode]}</b><ArrowRight size={16}/><b>{modeLabel[mode]}{change.delivered && ' · 继承桶 ACL'}</b></div>
          {custom && <><b>提交后的完整授权</b><GrantList owner={state.owner} grants={grants}/></>}
          <Notice tone="warn">此操作将替换{bucket ? '整个桶' : '此对象'}的 ACL，原有未列出的授权将被移除。
            {bucket ? '依赖桶权限的对象可能受到影响。' : '不会重写文件内容。'}</Notice>
        </>}
        {editable && changed && <Impact {...{ target, profile, change }} owner={state.owner}/>}
        {review && highRisk && <Field label="输入完整桶名以确认高风险授权">
          <input value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder={target.bucket} autoComplete="off"/>
        </Field>}
        {!review && <p className="access-note">ACL 仅反映访问控制列表。实际访问还取决于桶策略、身份授权和公共访问限制。{bucket && '修改桶 ACL 不会批量重写对象 ACL。'}</p>}
      </>}
    </div>
  </Modal>
}
