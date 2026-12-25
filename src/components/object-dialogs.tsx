import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownToLine, ArrowUp, ChevronRight, Copy, ExternalLink, Folder, Globe, Info, Link2, LoaderCircle,
  LockKeyhole, PencilLine, Save, TableProperties, Trash2
} from 'lucide-react'
import { formatSize, formatTime, leaf, parentOf, type Bucket, type ObjectItem, type Mutation, type Place, type Profile, type Preview, type Job } from '../../shared/model'
import { call, copyText, message } from '../api'
import { objectPath, storageName, useRequest, type Toast } from '../state'
import { ItemIcon } from './icons'
import { Btn, Empty, Field, IconButton, Modal, Notice, Spinner } from './ui'

import { AclDialog } from './acl'
import { ObjectHeaders } from './object-headers'
import { ContentTypeEditor } from './content-type-editor'
import { useFolders } from '../folders'

export type ObjectAction = 'mkdir' | 'rename' | 'remove' | 'copy' | 'move' | 'info' | 'headers' | 'contentType' | 'preview' | 'share' | 'address' | 'acl'
export type ActionState = { kind: ObjectAction; items: ObjectItem[] }
type Props = ActionState & {
  bucket: Bucket; manageDomains: () => void
  updated: (item: ObjectItem) => void
  place: Place; profiles: Profile[]; profile: Profile; close: () => void; notify: Toast
  download: (items: ObjectItem[]) => void; changed: (text: string, partial?: boolean) => void
}
const target = ({ place, items }: Props) => ({ ...place, keys: items.map(x => x.key) })
const ref = ({ place, items }: Props) => ({ ...place, key: items[0].key })

function Selected({ items }: { items: ObjectItem[] }) {
  return <div className="selected-preview">
    {items.slice(0, 4).map(item => <div key={item.key}>
      <ItemIcon item={item} size={26}/><span className="ellipsis" title={item.key}>{leaf(item.key)}</span>
      <small>{item.folder ? '文件夹' : formatSize(item.size)}</small>
    </div>)}
    {items.length > 4 && <small>另有 {items.length - 4} 项</small>}
  </div>
}
function partial(r: Mutation) {
  if (r.stopped) return '已停止。已完成的操作将保留。'
  return r.failed.length + ' 项操作失败。' + r.failed.slice(0, 3).map(f => f.key + '（' + f.message + '）').join('　')
}
function BatchProgress({ id }: { id: string }) {
  const [job, setJob] = useState<Job>()
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const timer = setInterval(() => {
      call('jobs', { ids: [id] }, controller.signal).then(jobs => {
        if (!controller.signal.aborted && jobs[0]) setJob(jobs[0])
      }).catch(() => {})
    }, 400)
    return () => { controller.abort(); clearInterval(timer) }
  }, [id])
  if (!job?.phase || job.state !== 'running') return null
  const labels = { listing: '正在核对清单', copy: '复制对象', remove: '删除对象', cleanup: '移除源对象' }
  return <div className="batch-progress">
    <div><strong>{labels[job.phase]}</strong>
      {!!job.total && <small>{job.loaded} / {job.total}</small>}
      <span className="spacer"/><Btn tone="link" disabled={stopping} onClick={() => {
        setStopping(true)
        call('cancel', { id }).catch(() => setStopping(false))
      }}>{stopping ? '正在停止…' : '停止后续操作'}</Btn>
    </div>
    <progress max={job.total || 1} value={job.total ? job.loaded : undefined}/>
    {job.key && <small className="ellipsis">{job.key}</small>}
  </div>
}
function NameDialog(props: Props) {
  const { items, place, kind, close, changed } = props
  const creating = kind === 'mkdir'
  const original = creating ? '' : leaf(items[0].key)
  const [value, set] = useState(original)
  const [busy, setBusy] = useState(false)
  const [batch, setBatch] = useState('')
  const [incomplete, setIncomplete] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (creating) return
    const dot = original.lastIndexOf('.')
    input.current?.setSelectionRange(0, items[0].folder || dot <= 0 ? original.length : dot)
  }, [])
  const name = value.trim()
  const valid = name && name !== original
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!valid || busy) return
    if (name === '.' || name === '..' || /[/\\]/.test(name)) { setError('名称中不能包含路径分隔符，也不能使用 . 或 ..。'); return }
    setBusy(true)
    try {
      if (creating) await call('mkdir', { ...place, key: place.prefix + name + '/' })
      else {
        const parent = parentOf(items[0].key)
        const taskId = crypto.randomUUID()
        setBatch(taskId)
        const result = await call('relocate', {
          ...target(props), taskId, fromPrefix: parent, dest: { ...place, prefix: parent }, move: true, rename: name
        })
        if (result.failed.length || result.stopped) {
          setIncomplete(true)
          throw new Error('已复制 ' + result.count + ' 个对象，已移除 ' + (result.removed || 0) + ' 个源对象。' + partial(result))
        }
      }
      changed(creating ? '已创建文件夹 ' + name : '已重命名为 ' + name)
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  const dismiss = () => incomplete ? changed('列表已刷新', true) : close()
  return <Modal title={creating ? '新建文件夹' : '重命名'} onClose={dismiss} busy={busy} footer={<>
    {busy && batch && <BatchProgress id={batch}/>}
    <Btn disabled={busy} onClick={dismiss}>{incomplete ? '关闭' : '取消'}</Btn>
    {!incomplete && <Btn type="submit" form="object-name" tone="primary" disabled={!valid || busy}>{busy ? '处理中…' : creating ? '创建' : '确定'}</Btn>}
  </>}>
    <form id="object-name" className="stack" onSubmit={submit}>
      <Field label={creating ? '文件夹名称' : '新名称'}><input data-focus ref={input} value={value}
        placeholder="请输入名称" onChange={e => set(e.target.value)} disabled={busy || incomplete}/></Field>
      <small className="break">位置　{place.bucket}/{creating ? place.prefix : parentOf(items[0].key)}</small>
      {error && <Notice tone="error">{error}</Notice>}
    </form>
  </Modal>
}

function RemoveDialog(props: Props) {
  const { items, place, profile, close, changed } = props
  const plan = useRequest(signal => call('plan', target(props), signal), [])
  const [busy, setBusy] = useState(false)
  const [batch, setBatch] = useState('')
  const [error, setError] = useState('')
  const [failed, setFailed] = useState(false)
  async function remove() {
    if (!plan.data || busy) return
    setBusy(true)
    try {
      const taskId = crypto.randomUUID()
      setBatch(taskId)
      const r = await call('remove', { ...target(props), revision: plan.data.revision, taskId })
      if (r.failed.length || r.stopped) {
        setFailed(true)
        setError('成功删除 ' + r.count + ' 个对象。' + partial(r))
        setBusy(false)
        return
      }
      changed('已删除 ' + r.count + ' 个对象')
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  const dismiss = () => failed ? changed('列表已刷新', true) : close()
  return <Modal title="确认删除" onClose={dismiss} busy={busy} footer={<>
    {busy && batch && <BatchProgress id={batch}/>}
    <Btn disabled={busy} onClick={dismiss}>{failed ? '关闭' : '取消'}</Btn>
    {!failed && <Btn tone="danger" icon={Trash2} disabled={!plan.data || busy} onClick={remove}>{busy ? '正在删除…' : '确认删除'}</Btn>}
  </>}>
    <div className="stack">
      <p>将从 <b>{profile.name} / {place.bucket}</b> 删除以下内容。</p>
      <Selected items={items}/>
      {plan.loading && <Spinner label="正在核对所选内容…"/>}
      {plan.data && <Notice tone="warn">共 {plan.data.count} 个对象（{formatSize(plan.data.bytes)}），包括所选文件夹中的全部内容。此工具无法撤销删除。</Notice>}
      {(error || plan.error) && <Notice tone="error">{error || plan.error}</Notice>}
    </div>
  </Modal>
}

function DestinationDialog(props: Props) {
  const { items, place, profiles, kind, close, changed } = props
  const move = kind === 'move'
  const label = move ? '移动' : '复制'
  const writable = profiles.filter(x => !x.readOnly)
  const [dest, setDest] = useState(() => props.profile.readOnly
    ? { profileId: writable[0].id, bucket: writable[0].bucket, prefix: writable[0].prefix } : place)
  const p = profiles.find(x => x.id === dest.profileId)!
  const buckets = useRequest(signal => call('buckets', { profileId: p.id }, signal), [p.id])
  const [path, setPath] = useState(dest.prefix)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [batch, setBatch] = useState('')
  const bucket = dest.bucket || buckets.data?.[0]?.name || ''
  const folders = useFolders({ ...dest, bucket })
  function navigate(next: Place) {
    setDest(next)
    setPath(next.prefix)
    setError('')
  }
  const normalized = path.trim().replace(/^\/+|\/+$/g, '')
  const prefix = normalized ? normalized + '/' : ''
  const same = p.id === place.profileId && bucket === place.bucket && prefix === place.prefix
  async function submit() {
    if (busy || !bucket || same) return
    setBusy(true)
    try {
      const taskId = crypto.randomUUID()
      setBatch(taskId)
      const r = await call('relocate', { ...target(props), taskId, fromPrefix: place.prefix, dest: { ...dest, bucket, prefix }, move })
      if (r.failed.length || r.stopped) {
        setFailed(true)
        setError('已复制 ' + r.count + ' 个对象。' + (move ? '已移除 ' + (r.removed || 0) + ' 个源对象。' : '') + partial(r))
        setBusy(false)
      } else changed('已' + label + ' ' + r.count + ' 个对象')
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  const dismiss = () => failed ? changed('列表已刷新', true) : close()
  return <Modal title={label + '到'} onClose={dismiss} width={555} busy={busy} footer={<>
    {busy && batch && <BatchProgress id={batch}/>}
    <span className="muted ellipsis">{items.length} 个所选项目</span><span className="spacer"/>
    <Btn onClick={dismiss} disabled={busy}>{failed ? '关闭' : '取消'}</Btn>
    {!failed && <Btn icon={busy ? LoaderCircle : undefined} className={busy ? 'working' : ''} tone="primary" disabled={busy || !bucket || same}
      onClick={submit}>{busy ? '处理中…' : label + '到此处'}</Btn>}
  </>}>
    <fieldset className="stack" disabled={busy || failed}>
      <div className="pair">
        <Field label="目标连接">
          <select value={p.id} onChange={e => {
            const next = profiles.find(x => x.id === e.target.value)!
            navigate({ profileId: next.id, bucket: next.bucket, prefix: next.prefix })
          }}>{writable.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </Field>
        <Field label="目标存储桶">
          <select value={bucket} onChange={e => navigate({ ...dest, bucket: e.target.value, prefix: p.prefix })}>
            {buckets.data?.map(b => <option key={b.name}>{b.name}</option>)}
          </select>
        </Field>
      </div>
      <Field label="目标目录"><div className="path-field">
        <IconButton label="上级目录" icon={ArrowUp} disabled={dest.prefix === p.prefix} onClick={() => navigate({ ...dest, prefix: parentOf(dest.prefix) })}/>
        <input value={path} placeholder="存储桶根目录" onChange={e => setPath(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') navigate({ ...dest, prefix }) }}/>
      </div></Field>
      <div className="folder-dest scroll">
        {buckets.error && <Notice tone="error">{buckets.error}</Notice>}
        {folders.keys.map(key => <button key={key} onClick={() => navigate({ ...dest, prefix: key })}>
          <Folder size={17}/><span className="ellipsis">{leaf(key)}</span><ChevronRight size={15}/></button>)}
        {folders.error && <Notice tone="error">{folders.error}</Notice>}
        {buckets.loading || folders.loading ? <Spinner/> :
          folders.next || folders.error ? <Btn tone="link" onClick={folders.more}>{folders.error ? '重试' : '加载更多文件夹'}</Btn> :
            !folders.keys.length && !buckets.error && <small>{bucket ? '没有子文件夹，可输入目标目录' : '此连接下没有存储桶'}</small>}
      </div>
      <small>不会覆盖同名对象。跨桶传输经本机中转，使用目标桶的默认权限和存储设置。</small>
      {error && <Notice tone="error">{error}</Notice>}
    </fieldset>
  </Modal>
}

function InfoDialog(props: Props) {
  const { items: [item], close, profile, place } = props
  const [headers, setHeaders] = useState(!item.folder && props.kind === 'headers')
  const [editing, setEditing] = useState<'menu' | 'details' | undefined>(
    !item.folder && !profile.readOnly && props.kind === 'contentType' ? 'menu' : undefined)
  const [status, setStatus] = useState<{ text: string; warning?: boolean }>()
  const [revision, setRevision] = useState(0)
  const refresh = () => { setStatus(undefined); setRevision(value => value + 1) }
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const info = useRequest(async signal => {
    if (item.folder) return { plan: await call('plan', target(props), signal) }
    return { file: await call('head', ref(props), signal) }
  }, [revision])
  const file = info.data?.file
  const plan = info.data?.plan
  const path = objectPath(profile, place.bucket, item.key)
  if (editing && file && !profile.readOnly) return <ContentTypeEditor file={file} profile={profile} bucket={place.bucket}
    cancel={() => editing === 'menu' ? close() : setEditing(undefined)}
    refresh={() => { setEditing(undefined); refresh() }}
    saved={(updated, warning) => {
      props.updated(updated)
      info.updateData(() => ({ file: updated }))
      setEditing(undefined)
      setStatus({ text: warning || '内容类型已更新为 ' + updated.contentType, warning: !!warning })
    }}/>
  const edit = !item.folder && !profile.readOnly && file && !file.contentTypeLocked &&
    <Btn tone="link" icon={PencilLine} onClick={() => setEditing('details')}>修改内容类型</Btn>
  return <Modal title={item.folder ? '文件夹详情' : '对象详情'} width={item.folder ? 535 : 704}
    className="info-dialog" onClose={close} footer={<>
    {headers && (edit || (file && <span className="muted-row"><LockKeyhole size={14}/>只读</span>))}
    <span className="spacer"/>
    <Btn icon={Copy} onClick={() => copyText(path).then(() => setCopied(true), e => setError(message(e)))}>{copied ? '已复制' : '复制路径'}</Btn>
    <Btn tone="primary" onClick={close}>关闭</Btn>
  </>}>
    <div className="stack">
      {item.folder ? <Selected items={[item]}/> : <>
        <div className="info-target">
          <ItemIcon item={item} size={34}/>
          <div>
            <strong className="ellipsis" title={item.key}>{leaf(item.key)}</strong>
            <small className="ellipsis" title={path}>{path}</small>
          </div>
          <span>{formatSize(file?.size ?? item.size)}</span>
        </div>
        <div className="link-modes" role="group" aria-label="对象详情视图">
          <button type="button" aria-pressed={!headers} onClick={() => setHeaders(false)}><Info size={16}/>基本信息</button>
          <button type="button" aria-pressed={headers} onClick={() => setHeaders(true)}><TableProperties size={16}/>HTTP 头与元数据</button>
        </div>
      </>}
      {status && <Notice tone={status.warning ? 'warn' : 'success'}>{status.text}</Notice>}
      {!profile.readOnly && file?.contentTypeLocked && <Notice tone="warn">{file.contentTypeLocked}</Notice>}
      {headers ? <ObjectHeaders file={file} local={profile.provider === 'local'} refresh={refresh}/> :
      <dl className="details">
        <dt>对象路径</dt><dd>{path}</dd>
        <dt>连接</dt><dd>{profile.name}</dd>
        <dt>存储桶</dt><dd>{place.bucket}</dd>
        {file && <>
          <dt>存储类型</dt><dd>{storageName(file)}</dd>
          <dt>大小</dt><dd>{formatSize(file.size)}（{file.size.toLocaleString()} 字节）</dd>
          <dt>修改时间</dt><dd>{formatTime(file.modified)}</dd>
          <dt>内容类型</dt><dd className="info-type"><span>{file.headers?.['Content-Type'] ?? '未设置'}</span>{edit}</dd>
          <dt>ETag</dt><dd>{file.etag || '—'}</dd>
          <dt>自定义元数据</dt><dd><Btn tone="link" onClick={() => setHeaders(true)}>
            {Object.keys(file.metadata || {}).length} 项<ChevronRight size={15}/></Btn></dd>
        </>}
        {plan && <><dt>对象数</dt><dd>{plan.count}（含目录标记）</dd><dt>大小</dt><dd>{formatSize(plan.bytes)}</dd></>}
      </dl>}
      {info.loading && <Spinner label={item.folder ? '正在统计文件夹…' : '正在读取对象信息…'}/>}
      {info.error && <Notice tone="error">{info.error} <Btn tone="link" onClick={refresh}>重试</Btn></Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  </Modal>
}

function ShareDialog(props: Props) {
  const [signed, setSigned] = useState(props.kind === 'share')
  const [seconds, setSeconds] = useState(3600)
  // A domain edit invalidates generated URLs but keeps the chosen tab and TTL.
  return <LinkPanel key={JSON.stringify(props.bucket.access)} {...props} {...{ signed, setSigned, seconds, setSeconds }}/>
}

function LinkPanel(props: Props & {
  signed: boolean; setSigned: (value: boolean) => void; seconds: number; setSeconds: (value: number) => void
}) {
  const { signed, setSigned, seconds, setSeconds } = props
  const { access } = props.bucket
  const [origin, setOrigin] = useState(access?.preferred || '')
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function reset() { setUrl(''); setCopied(false); setError('') }
  useEffect(() => {
    if (signed) return
    const ctl = new AbortController()
    call('address', { ...ref(props), origin }, ctl.signal).then(
      link => { if (!ctl.signal.aborted) setUrl(link) },
      e => { if (!ctl.signal.aborted) setError(message(e)) }
    )
    return () => ctl.abort()
  }, [signed, origin])
  async function sign() {
    setBusy(true)
    reset()
    try { setUrl(await call('sign', { ...ref(props), origin, seconds })) }
    catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <Modal title="获取对象链接" onClose={props.close} width={562} footer={<>
    <Btn onClick={props.close}>关闭</Btn>
    {url && <Btn icon={ExternalLink} onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>打开链接</Btn>}
    {signed && !url ? <Btn tone="primary" icon={Link2} onClick={sign} disabled={busy}>生成链接</Btn> :
      <Btn tone="primary" icon={Copy} disabled={!url} onClick={() => copyText(url).then(() => setCopied(true), e => setError(message(e)))}>
        {copied ? '已复制' : '复制链接'}</Btn>}
  </>}>
    <div className="stack">
      <Selected items={props.items}/>
      <div className="link-modes">
        <button aria-pressed={signed} disabled={busy} onClick={() => { if (!signed) { reset(); setSigned(true) } }}><Link2 size={15}/>签名地址</button>
        <button aria-pressed={!signed} disabled={busy} onClick={() => { if (signed) { reset(); setSigned(false) } }}><Globe size={15}/>访问地址</button>
      </div>
      <div className="domain-choice">
        <Field label="访问域名">
          <select aria-label="访问域名" value={origin} disabled={busy} onChange={e => { reset(); setOrigin(e.target.value) }}>
            <option value="">默认服务域名</option>
            {access?.domains.map(d => <option key={d.origin} value={d.origin}>{d.origin}{d.pathStyle ? ' · 含桶名' : ''}</option>)}
          </select>
        </Field>
        <Btn disabled={busy} onClick={props.manageDomains}>管理域名</Btn>
      </div>
      {signed && <Field label="有效期">
        <select value={seconds} disabled={busy} onChange={e => { reset(); setSeconds(Number(e.target.value)) }}>
          <option value={60}>1 分钟</option><option value={300}>5 分钟</option><option value={900}>15 分钟</option>
          <option value={3600}>1 小时</option><option value={86400}>1 天</option><option value={604800}>7 天</option>
        </select>
      </Field>}
      {url && <textarea className="link-output" aria-label="对象链接" readOnly rows={signed ? 4 : 2} value={url} onFocus={e => e.target.select()}/>}
      {signed ? <Notice tone="warn">持有签名地址的人可在有效期内读取对象，请只使用可信域名。临时凭证过期后链接也会失效。</Notice> :
        <Notice>访问地址不含签名。私有对象请使用签名地址，无需修改对象的访问权限。</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  </Modal>
}

function Media({ data, name }: { data: Preview; name: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const bytes = Uint8Array.from(atob(data.content), c => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: data.mime }))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [data])
  if (!src) return <Spinner/>
  return <div className="media-frame">{
    data.type === 'image' ? <img alt={name} src={src}/> :
      data.type === 'video' ? <video controls src={src}/> :
        data.type === 'audio' ? <audio controls src={src}/> :
          <iframe src={src} title={name}/>
  }</div>
}
function PreviewDialog(props: Props) {
  const { items, close, download, changed } = props
  const item = items[0]
  const source = useRequest(signal => call('preview', ref(props), signal), [])
  const data = source.data
  const [draft, setDraft] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState<'save' | 'leave'>()
  const dirty = draft !== undefined && data?.content !== draft
  const dismiss = () => dirty ? setConfirming('leave') : close()
  async function save() {
    if (draft == null || busy) return
    setBusy(true)
    try {
      await call('write', { ...ref(props), etag: data?.etag, text: draft })
      changed('已保存 ' + leaf(item.key))
    } catch (e) { setConfirming(undefined); setError(message(e)); setBusy(false) }
  }
  return <>
    <Modal title={<><ItemIcon item={item} size={26}/><span className="ellipsis" title={item.key}>{leaf(item.key)}</span></>}
      onClose={dismiss} width={895} busy={busy} className="preview-dialog" footer={<>
        <span className="muted ellipsis">{formatSize(item.size)}　{formatTime(item.modified)}</span><span className="spacer"/>
        {draft != null ? <>
          <Btn disabled={busy} onClick={() => dirty ? setConfirming('leave') : setDraft(undefined)}>取消编辑</Btn>
          <Btn tone="primary" icon={Save} disabled={!dirty || busy} onClick={() => setConfirming('save')}>保存更改</Btn>
        </> : <>
          {!props.profile.readOnly && data?.type === 'text' && !data.truncated && !!data.etag &&
            <Btn icon={PencilLine} onClick={() => setDraft(data.content)}>编辑</Btn>}
          <Btn icon={ArrowDownToLine} tone="primary" onClick={() => { close(); download(items) }}>下载</Btn>
        </>}
      </>}>
      {source.loading && <Spinner label="正在读取文件…"/>}
      {source.error && <Empty title="无法预览" description={source.error}/>}
      {error && <Notice tone="error">{error}</Notice>}
      {data && (data.type === 'text' ?
        <>{data.truncated && <Notice>大文件仅显示前 1 MB 内容，无法直接编辑。</Notice>}
          {draft != null ? <textarea aria-label="编辑文件内容" value={draft} spellCheck={false} autoFocus
            onChange={e => setDraft(e.target.value)} disabled={busy}/> : <pre>{data.content || '（空文件）'}</pre>}</> :
        <Media data={data} name={item.key}/>)}
    </Modal>
    {confirming && <Modal title={confirming === 'save' ? '覆盖原文件' : '放弃更改'} width={410} busy={busy}
      onClose={() => setConfirming(undefined)} footer={<>
        <Btn disabled={busy} onClick={() => setConfirming(undefined)}>取消</Btn>
        {confirming === 'save' ? <Btn tone="primary" onClick={save} disabled={busy}>确认保存</Btn> :
          <Btn tone="danger" onClick={close}>放弃更改</Btn>}
      </>}>
      <p>{confirming === 'save' ? '将以 UTF-8 文本覆盖原文件。云端自定义元数据和对象级权限可能重置为默认值。' : '尚未保存的编辑内容将丢失。'}</p>
    </Modal>}
  </>
}
export function ObjectDialog(props: Props) {
  switch (props.kind) {
    case 'mkdir': case 'rename': return <NameDialog {...props}/>
    case 'remove': return <RemoveDialog {...props}/>
    case 'move': case 'copy': return <DestinationDialog {...props}/>
    case 'info': case 'headers': case 'contentType': return <InfoDialog {...props}/>
    case 'preview': return <PreviewDialog {...props}/>
    case 'share': case 'address': return <ShareDialog {...props}/>
    case 'acl': return <AclDialog profile={props.profile} close={props.close}
      target={{ scope: 'object', bucket: props.place.bucket, profileId: props.profile.id, key: props.items[0].key }}/>
  }
}
