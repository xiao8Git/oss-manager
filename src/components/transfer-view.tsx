import { useRef, useState } from 'react'
import {
  ArrowDownToLine, ArrowUpFromLine, ArrowDownUp, CheckCircle2, CircleAlert, CloudUpload, FolderOpen,
  FolderPlus, LoaderCircle, RotateCw, Trash2, X, FilePlus2
} from 'lucide-react'
import { formatSize, formatTime, type Place, type Profile } from '../../shared/model'
import { message } from '../api'
import { droppedFiles, pickedFiles, type LocalFile, type Queue, type Status } from '../transfers'
import { objectPath } from '../state'
import { Btn, CheckBox, Empty, IconButton, Modal, Notice } from './ui'
import { ItemIcon } from './icons'

export const directoryAttrs = { webkitdirectory: '' }

export function UploadDialog({ initial, place, profile, close, submit }: {
  initial: LocalFile[]; place: Place; profile: Profile; close: () => void; submit: (files: LocalFile[], overwrite: boolean) => void
}) {
  const [items, setItems] = useState(initial)
  const [overwrite, setOverwrite] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const write = (next: LocalFile[]) => {
    const combined = [...items, ...next]
    const uniq = new Map(combined.map(f => [f.path, f]))
    setItems([...uniq.values()])
    setError(uniq.size < combined.length ? '同一路径只会上传最后选择的文件。' : '')
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) write(pickedFiles(e.target.files))
    e.target.value = ''
  }
  const total = items.reduce((v, i) => v + i.file.size, 0)
  const path = objectPath(profile, place.bucket, place.prefix)
  return <Modal title="上传文件" width={610} onClose={close} footer={<>
    <span className="muted">{items.length} 个文件 · {formatSize(total)}</span>
    <span className="spacer"/><Btn onClick={close}>取消</Btn>
    <Btn tone="primary" icon={ArrowUpFromLine} disabled={!items.length} onClick={() => submit(items, overwrite)}>开始上传</Btn>
  </>}>
    <div className="stack">
      <div className="upload-to"><span>上传到</span><strong className="ellipsis" title={path}>{path}</strong></div>
      <input hidden ref={files} type="file" multiple onChange={pick} aria-label="选择上传文件"/>
      <input hidden ref={folder} type="file" multiple {...directoryAttrs} onChange={pick} aria-label="选择上传文件夹"/>
      <div className={'drop-zone' + (dragging ? ' active' : '')} onDragOver={e => { e.preventDefault(); e.stopPropagation(); setDragging(true) }}
        onDragLeave={() => setDragging(false)} onDrop={async e => {
          e.preventDefault(); e.stopPropagation(); setDragging(false)
          try { write(await droppedFiles(e.dataTransfer)) } catch (err) { setError(message(err)) }
        }}>
        <CloudUpload size={33}/><strong>拖拽文件或文件夹到这里</strong>
        <div className="row">
          <Btn icon={FilePlus2} onClick={() => files.current?.click()}>选择文件</Btn>
          <Btn icon={FolderPlus} onClick={() => folder.current?.click()}>选择文件夹</Btn>
        </div>
      </div>
      {!!items.length && <div className="upload-list scroll">{items.slice(0, 200).map((item, i) =>
        <div key={i}>
          <ItemIcon item={{ key: item.path, folder: false }} size={23}/>
          <span title={item.path} className="ellipsis">{item.path}</span><small>{formatSize(item.file.size)}</small>
          <IconButton icon={X} label="移除文件" onClick={() => setItems(items.filter(x => x !== item))}/>
        </div>)}
        {items.length > 200 && <small>另有 {items.length - 200} 个文件</small>}
      </div>}
      {error && <Notice tone="warn">{error}</Notice>}
      <CheckBox checked={overwrite} onChange={e => setOverwrite(e.target.checked)}>覆盖同名文件</CheckBox>
      {overwrite && <Notice tone="warn">同名对象将被替换。请确认目标路径和文件内容。</Notice>}
    </div>
  </Modal>
}

const labels: Record<Status, string> = {
  queued: '等待中', running: '传输中', done: '已完成', failed: '失败', cancelled: '已取消'
}
const filters = { all: '全部', running: '进行中', done: '已完成', failed: '失败 / 取消' } as const
export function TransferPage({ queue, browse }: { queue: Queue; browse: (place?: Place) => void }) {
  const [tab, setTab] = useState<keyof typeof filters>('all')
  const { tasks, active, retry, cancel, clear, dismiss } = queue
  const visible = [...tasks].reverse().filter(t => tab === 'all' || tab === t.status ||
    (tab === 'running' && t.status === 'queued') || (tab === 'failed' && t.status === 'cancelled'))
  return <main className="page scroll">
    <div className="page-width">
      <div className="page-heading"><div><h1>传输列表</h1><p>本次会话共 {tasks.length} 项，{active} 项正在传输或等待</p></div>
        <Btn icon={Trash2} disabled={tasks.length === active} onClick={clear}>清除记录</Btn>
      </div>
      <div className="tabs">
        {Object.entries(filters).map(([id, label]) => <button key={id} className={id === tab ? 'active' : ''}
          onClick={() => setTab(id as keyof typeof filters)}>{label}</button>)}
      </div>
      {!visible.length ? <Empty icon={ArrowDownUp} title="暂无传输任务" description="上传和下载的文件会显示在这里">
        <Btn icon={FolderOpen} onClick={() => browse()}>浏览文件</Btn></Empty> :
      <div className="task-list">{visible.map(t => {
        const active = t.status === 'running' || t.status === 'queued'
        const percent = t.status === 'done' ? 100 : t.size ? Math.min(99, Math.floor(t.loaded / t.size * 100)) : 0
        return <div key={t.id} className={'task ' + t.status}>
          <span className={'direction ' + t.direction} title={t.direction === 'upload' ? '上传' : '下载'}>{t.direction === 'upload' ? <ArrowUpFromLine/> : <ArrowDownToLine/>}</span>
          <div className="task-name"><strong title={t.name}>{t.name}</strong>
            <button title="打开所在目录" onClick={() => browse(t.place)}>{t.place.bucket}/{t.place.prefix}</button>
            {t.status === 'failed' && <small className="danger-text">{t.error}</small>}
          </div>
          <div className="meter">
            <span>{formatSize(t.size)}{active && t.speed > 0 ? ' · ' + formatSize(Math.round(t.speed)) + '/s' : ''}</span>
            <progress max="100" value={percent}/></div>
          <span className="task-time">{formatTime(new Date(t.created).toISOString())}</span>
          <div className="task-status">
            {t.status === 'done' && <CheckCircle2 size={16}/>}
            {t.status === 'failed' && <CircleAlert size={16}/>}
            {t.status === 'running' ? <><LoaderCircle size={15} className="spin"/>{percent}%</> : labels[t.status]}
          </div>
          <div className="row">
            {active ? <IconButton icon={X} label="取消传输" onClick={() => cancel(t)}/> : <>
              {t.status !== 'done' && <IconButton icon={RotateCw} label="重试" onClick={() => retry(t)}/>}
              <IconButton icon={Trash2} label="移除记录" onClick={() => dismiss(t)}/>
            </>}
          </div>
        </div>
      })}</div>}
    </div>
  </main>
}
