import { useEffect, useState } from 'react'
import { Braces, FilePlus2, RefreshCw, Trash2 } from 'lucide-react'
import type { Profile } from '../../shared/model'
import { parsePolicy, policyKey, policySkeleton, type PolicySnapshot, type PolicyEdit } from '../../shared/policy'
import { checked } from '../../shared/permission-json'
import { providers } from '../../shared/providers'
import { call, message } from '../api'
import { Btn, Field, Modal, Notice, Spinner } from './ui'
import { JsonEditor } from './json-editor'

export function PolicyDialog({ profile, bucket, close }: { profile: Profile; bucket: string; close: () => void }) {
  const [state, setState] = useState<PolicySnapshot>()
  const [text, setText] = useState('')
  const [review, setReview] = useState<PolicyEdit['operation']>()
  const [name, setName] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [success, setSuccess] = useState(false)
  const { provider, id: profileId } = profile
  const removing = review === 'delete'
  const editable = !!state && !state.locked && !profile.readOnly
  const present = !!state?.text
  const parsed = text.trim() ? checked(() => parsePolicy(text, provider, bucket)) : undefined
  const info = parsed?.data
  const changed = !!info && policyKey(info.compact) !== policyKey(state?.text ?? null)
  const title = removing ? '确认移除桶策略' : review ? '确认保存桶策略' : '桶策略 JSON'

  function edit(value: string) {
    setText(value)
    setError(''); setWarning(''); setSuccess(false)
  }
  function populate(next?: PolicySnapshot) {
    setState(next)
    edit(next?.text || '')
    setReview(undefined); setName('')
  }
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    populate()
    call('getPolicy', { profileId, bucket }, controller.signal).then(
      data => { if (!controller.signal.aborted) populate(data) },
      e => { if (!controller.signal.aborted) setError(message(e)) }
    ).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [profileId, bucket, refresh])
  function preview(action?: PolicyEdit['operation']) {
    setName(''); setReview(action); setError(''); setSuccess(false)
  }
  async function submit() {
    if (!state || !editable || busy || !review || name !== bucket || (removing ? !present : !changed)) return
    const operation: PolicyEdit = removing ? { operation: 'delete' } : { operation: 'put', text }
    setBusy(true)
    try {
      const result = await call('setPolicy', { profileId, bucket, revision: state.revision, confirmed: true, confirmName: name, ...operation })
      populate(result.state)
      setWarning(result.warning || '')
      setSuccess(!result.warning)
    } catch (e) {
      preview()
      setError(message(e))
    } finally { setBusy(false) }
  }
  return <Modal title={title} width={752} onClose={close} busy={busy} className="acl-dialog policy-dialog" footer={<>
    {error && <Notice tone="error">{error}</Notice>}
    {warning && <Notice tone="warn">{warning}</Notice>}
    {success && <Notice tone="success">{present ? '桶策略已更新并回读确认。' : '桶策略已移除并回读确认。'}</Notice>}
    {!review && <Btn tone="quiet" icon={RefreshCw} disabled={loading} onClick={() => setRefresh(n => n + 1)}>刷新策略</Btn>}
    <span className="spacer"/>
    <Btn disabled={busy} onClick={review ? () => preview() : close}>{review ? '返回编辑' : '关闭'}</Btn>
    {editable && (review ?
      <Btn tone="danger" disabled={name !== bucket || busy} onClick={submit}>{busy ? '提交中…' : removing ? '确认移除' : '确认保存'}</Btn> :
      <Btn tone="primary" disabled={!changed} onClick={() => preview('put')}>检查变更</Btn>)}
  </>}>
    <div className="stack" key={review || 'edit'}>
      <div className="access-target"><Braces size={18}/><strong>{bucket}</strong>
        <small>整个存储桶 · {providers[provider].product}</small></div>
      {loading && <Spinner label="正在读取桶策略…"/>}
      {state && <>
        {state.locked && <Notice>{state.locked}</Notice>}
        {!review ? <>
          <div className="policy-status">
            <span>{present ? '此桶已配置策略' : '此桶尚未配置策略'}</span>
            {editable && (present ? <Btn tone="link" icon={Trash2} onClick={() => preview('delete')}>移除策略</Btn> :
              <Btn tone="link" icon={FilePlus2} disabled={!!text.trim()} onClick={() => edit(policySkeleton(provider))}>插入空白模板</Btn>)}
          </div>
          <JsonEditor label="桶策略 JSON 内容" text={text} placeholder={editable ? '粘贴包含 Statement 的完整策略，或插入空白模板' : '此桶尚未配置策略'}
            error={editable ? parsed?.error : undefined} update={editable ? edit : undefined}
            restore={editable ? () => edit(state.text || '') : undefined}
            hint={info ? info.count + ' 条声明 · ' + (info.count - info.deny) + ' 条允许 · ' + info.deny +
              ' 条拒绝 · 紧凑格式 ' + info.bytes + ' 字节' : undefined}/>
          <p className="access-note">桶策略和 ACL 分开管理。策略可影响整个桶及其对象，清空编辑器不会移除策略。具体授权规则由服务端校验。</p>
        </> : <>
          <Notice tone="warn">{removing ? '移除整个桶策略也会撤销其中的拒绝规则，可能让原本被限制的访问生效。' :
            present ? '此操作将替换整个桶策略，未保留的声明会被移除。' : '此操作将为整个桶创建策略。'}
            变更可能使你失去访问权限。请核对授权对象、操作、资源和条件。</Notice>
          {present && !removing && <details className="previous-policy"><summary>查看当前桶策略</summary>
            <JsonEditor label="当前策略" text={state.text!}/></details>}
          <JsonEditor label={removing ? '将移除的桶策略' : '将保存的桶策略'}
            text={removing ? state.text! : JSON.stringify(JSON.parse(info!.compact), null, 2)}/>
        </>}
        {!removing && !!info?.broad && <Notice tone="warn">检测到 {info.broad} 条允许声明包含通配主体或排除式授权，可能开放给大量用户。请核对限制条件。</Notice>}
        {review && <Field label="输入完整桶名以确认策略变更"><input placeholder={bucket} value={name} autoComplete="off"
          disabled={busy} onChange={e => setName(e.target.value)}/></Field>}
      </>}
    </div>
  </Modal>
}
