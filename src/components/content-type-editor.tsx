import { useState } from 'react'
import { Check, FileType, RefreshCw, Save } from 'lucide-react'
import { leaf, type ObjectDetails, type Profile } from '../../shared/model'
import { maxContentTypeLength, validContentType } from '../../shared/content-type'
import { call, message } from '../api'
import { objectPath } from '../state'
import { ItemIcon } from './icons'
import { Btn, Modal, Notice } from './ui'

const commonTypes = {
  '文本与网页': ['text/plain', 'text/plain; charset=utf-8', 'text/html; charset=utf-8', 'text/css', 'text/csv', 'text/javascript'],
  '应用与文档': ['application/json', 'application/json; charset=utf-8', 'application/xml', 'application/javascript',
    'application/pdf', 'application/zip', 'application/octet-stream'],
  '图片与媒体': ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif', 'audio/mpeg', 'video/mp4']
}

type Props = {
  file: ObjectDetails; profile: Profile; bucket: string; cancel: () => void; refresh: () => void
  saved: (file: ObjectDetails, warning?: string) => void
}

export function ContentTypeEditor({ file, profile, bucket, cancel, refresh, saved }: Props) {
  const original = file.headers?.['Content-Type'] ?? ''
  const [value, setValue] = useState(original)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const type = value.trim()
  const valid = validContentType(type)
  const changed = type !== original
  const suggested = file.suggestedType
  const path = objectPath(profile, bucket, file.key)
  const copies = profile.provider !== 'local' && profile.provider !== 'huawei'
  const locked = profile.readOnly || !!file.contentTypeLocked
  const active = /^(text\/html|image\/svg\+xml|application\/xhtml\+xml|(?:text|application)\/javascript)(?:\s*;|$)/i.test(type)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || locked || !changed || !valid || error) return
    setBusy(true)
    try {
      const result = await call('setContentType', {
        profileId: profile.id, bucket, key: file.key, contentType: type, revision: file.revision, confirmed: true
      })
      if (result.file) saved(result.file, result.warning)
      else setError(result.warning || '无法确认修改结果，请刷新对象信息。')
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <Modal title="修改内容类型" width={574} className="type-editor" onClose={cancel} busy={busy} footer={<>
    <Btn disabled={busy} onClick={cancel}>{locked ? '关闭' : '取消'}</Btn>
    {locked ? null : error ? <Btn tone="primary" icon={RefreshCw} onClick={refresh}>刷新对象信息</Btn> :
      <Btn type="submit" form="edit-object-type" tone="primary" icon={Save} disabled={busy || locked || !valid || !changed}>
        {busy ? '正在保存…' : '保存内容类型'}</Btn>}
  </>}>
    <form className="stack" id="edit-object-type" onSubmit={submit}>
      <div className="info-target">
        <ItemIcon item={file} size={34}/>
        <div>
          <strong className="ellipsis" title={file.key}>{leaf(file.key)}</strong>
          <small className="ellipsis" title={path}>{path}</small>
        </div>
      </div>
      <div className="type-original"><span>当前内容类型</span><code>{original || '未设置'}</code></div>
      {locked ? <Notice tone="warn">{file.contentTypeLocked || '此连接已开启只读模式。'}</Notice> : <>
        <div className="type-field">
          <label htmlFor="new-type">新内容类型 <small>Content-Type</small></label>
          <div className="row">
            <input data-focus id="new-type" aria-label="新内容类型" placeholder="例如 application/json" type="text"
              disabled={busy || !!error} value={value} autoComplete="off" spellCheck={false}
              onChange={e => setValue(e.target.value)} onFocus={e => e.target.select()} aria-invalid={!valid && changed}/>
            <select value="" aria-label="选择常用类型" disabled={busy || !!error} onChange={e => setValue(e.target.value)}>
              <option disabled value="">常用类型</option>
              {Object.entries(commonTypes).map(([label, types]) => <optgroup key={label} label={label}>
                {types.map(v => <option key={v} value={v}>{v}</option>)}
              </optgroup>)}
            </select>
          </div>
          {!valid && changed && <div role="alert" className="danger-text">{type.length > maxContentTypeLength
            ? '内容类型最多允许 ' + maxContentTypeLength + ' 个字符。'
            : '请输入完整的 MIME 类型，例如 text/plain; charset=utf-8'}</div>}
          {suggested && suggested !== original && <div className="type-suggestion">
            <FileType size={15}/>按扩展名推荐 <code>{suggested}</code>
            <Btn tone="link" disabled={busy || !!error || type === suggested} onClick={() => setValue(suggested)}>
              {type === suggested ? <><Check size={14}/>已采用</> : '使用推荐值'}
            </Btn>
          </div>}
        </div>
        <Notice>{copies ? '服务端会将对象复制到原位置，文件内容不变。复制可能产生费用，开启版本控制的桶会生成新版本。' :
          '只修改内容类型，文件内容和其他元数据保持不变。'}</Notice>
        {active && changed && <Notice tone="warn">浏览器可能按网页或脚本处理此文件。仅对来源可信的文件使用此类型。</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
      </>}
    </form>
  </Modal>
}
