import { useEffect, useState } from 'react'
import { ArrowRight, Braces, RefreshCw, ShieldCheck, Table2 } from 'lucide-react'
import {
  aclOptions, changeError, groupLabel, isOwner, matchesAcl, modeLabel, permissionLabel, publicRead, publicWrite,
  type AclChange, type AclMode, type AclRef, type AclSnapshot, type Grant
} from '../../shared/acl'
import { aclJson, parseAclJson } from '../../shared/acl-json'
import { checked } from '../../shared/permission-json'
import type { Profile } from '../../shared/model'
import { providers } from '../../shared/providers'
import { call, message } from '../api'
import { Btn, CheckBox, Field, Modal, Notice, Spinner } from './ui'
import { JsonEditor } from './json-editor'
import { AclMatrix, presetGrants } from './acl-matrix'

type Props = { profile: Profile; target: AclRef; close: () => void; openPolicy?: () => void }
type RuleProps = { owner: string; grants: Grant[] }

function GrantList({ grants, owner }: RuleProps) {
  if (!grants.length) return null
  return <div className="acl-list">
    {grants.map((g, i) => <div key={i}>
      <span>{isOwner(g, owner) ? '所有者' : g.kind === 'group' && Object.hasOwn(groupLabel, g.id) ? groupLabel[g.id] : g.id}</span>
      <span>{permissionLabel[g.permission]}{g.delivered && ' · 传递给对象'}</span>
    </div>)}
  </div>
}

function initial(data?: AclSnapshot): AclChange {
  if (!data) return { mode: 'private' }
  if (data.mode !== 'custom') return { mode: data.mode }
  return { mode: 'custom', grants: data.grants, delivered: data.delivered }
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

export function AclDialog({ target, profile, close, openPolicy }: Props) {
  const bucket = target.scope === 'bucket'
  const [state, setState] = useState<AclSnapshot>()
  const [draft, setDraft] = useState<AclChange>({ mode: 'private' })
  const [json, setJson] = useState<string>()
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
    setDraft(initial(data))
    setJson(prev => data && prev !== undefined ? aclJson(provider, data.owner, data) : undefined)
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
  const options = aclOptions(provider, target.scope)
  const editable = state && !state.locked && !profile.readOnly
  const jsonView = json !== undefined
  const parsed = state && jsonView ? checked(() => parseAclJson(provider, target.scope, state.owner, json)) : undefined
  const change = parsed?.data ?? draft
  const { mode } = change
  const same = state && matchesAcl(state, change)
  const grants = change.grants || (same ? state.grants : presetGrants(provider, state?.owner || '', mode))
  const custom = mode === 'custom'
  const highRisk = publicWrite(change)
  const invalid = parsed?.error || (state && changeError(provider, target.scope, state.owner, change))
  const changed = state && !same && !invalid
  function editing() { setSuccess(false); setError(''); setAlert(''); setName('') }
  function updateDraft(value: AclChange) { editing(); setDraft(value) }
  function changeView(asJson: boolean) {
    if (!state || asJson === jsonView) return
    if (asJson) setJson(aclJson(provider, state.owner, same ? state : draft))
    else {
      if (editable && parsed?.error && json !== aclJson(provider, state.owner, state)) return
      setDraft(same || !editable ? initial(state) : change)
      setJson(undefined)
    }
  }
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

  return <Modal title={review ? '确认修改 ACL' : bucket ? '桶 ACL' : '对象 ACL'} onClose={close} width={752} busy={busy}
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
      {!loading && !review && openPolicy && !state && <Btn icon={Braces} onClick={openPolicy}>桶策略 JSON</Btn>}
      {state && <>
        <dl className="details acl-details">
          <dt>所有者 ID</dt><dd>{state.owner}</dd>
          {state.versionId && <><dt>对象版本</dt><dd>{state.versionId}</dd></>}
          <dt>当前 ACL</dt><dd>{modeLabel[state.mode]}{state.delivered && ' · 继承桶 ACL'}</dd>
        </dl>
        {state.locked && <Notice>{state.locked}</Notice>}
        {!review && <>
          <div className="link-modes" role="group" aria-label="ACL 编辑方式">
            <button type="button" aria-pressed={!jsonView} onClick={() => changeView(false)}
              disabled={!!(editable && parsed?.error && json !== aclJson(provider, state.owner, state))}>
              <Table2 size={16}/>权限表</button>
            <button type="button" aria-pressed={jsonView} onClick={() => changeView(true)}><Braces size={16}/>ACL JSON</button>
          </div>
          {jsonView ? <JsonEditor label="ACL JSON 内容" text={json}
            error={editable ? invalid : undefined}
            hint={provider === 'aliyun' ? '此服务支持 ACL 预设。' :
              '使用 Owner 和 Grants 描述整份 ACL，或用 ACL 字段指定预设。所有者 ID 不可更改。'}
            update={editable ? value => { editing(); setJson(value) } : undefined}
            restore={editable ? () => { editing(); setJson(aclJson(provider, state.owner, state)) } : undefined}/> : <>
            {editable && <label className="acl-preset">访问权限
              <select aria-label="访问权限" value={mode} onChange={e => {
                const value = e.target.value as AclMode
                updateDraft(value === 'custom' ? { mode: value, grants: grants.length ? grants :
                  presetGrants(provider, state.owner, 'private'), delivered: change.delivered } : { mode: value })
              }}>
                {options.map(value => <option key={value} value={value}>{modeLabel[value]} · {value}</option>)}
              </select>
            </label>}
            {mode === 'default' ? <Notice>此对象沿用上级权限。选择自定义授权后可单独编辑。</Notice> :
              options.includes('custom') && <AclMatrix provider={provider} scope={target.scope} owner={state.owner}
                grants={grants} update={editable ? list => updateDraft({ mode: 'custom', grants: list, delivered: change.delivered }) : undefined}/>}
            {provider === 'huawei' && !bucket && <CheckBox checked={!!change.delivered} disabled={!editable}
              onChange={e => updateDraft({ mode: 'custom', grants, delivered: e.target.checked })}>同时继承桶 ACL</CheckBox>}
            {editable && invalid && <Notice tone="error">{invalid}</Notice>}
          </>}
        </>}
        {review && <>
          {!!state.grants.length && <><b>当前授权</b><GrantList owner={state.owner} grants={state.grants}/></>}
          <div className="acl-change"><b>{modeLabel[state.mode]}</b><ArrowRight size={16}/><b>{modeLabel[mode]}{change.delivered && ' · 继承桶 ACL'}</b></div>
          {custom && <><b>提交后的完整授权</b><GrantList owner={state.owner} grants={grants}/></>}
          <Notice tone="warn">此操作将替换{bucket ? '整个桶' : '此对象'}的 ACL，原有未列出的授权将被移除。
            {bucket ? '依赖桶权限的对象可能受到影响。' : '不会重写文件内容。'}</Notice>
        </>}
        {editable && changed && <Impact {...{ target, profile, change }} owner={state.owner}/>}
        {review && highRisk && <Field label="输入完整桶名以确认高风险授权">
          <input value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder={target.bucket} autoComplete="off"/>
        </Field>}
        {!review && <p className="access-note">实际访问还取决于桶策略、身份授权和公共访问限制。{bucket && '修改桶 ACL 不会批量重写对象 ACL。'}
          {openPolicy && <button type="button" className="policy-link" onClick={openPolicy}>桶策略 JSON</button>}</p>}
      </>}
    </div>
  </Modal>
}
