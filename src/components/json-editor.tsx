import { useEffect, useState } from 'react'
import { AlignLeft, Check, Copy, Undo2 } from 'lucide-react'
import { readDocument } from '../../shared/permission-json'
import { copyText, message } from '../api'
import { Btn, Notice } from './ui'

export function JsonEditor({ label, text, update, restore, error, hint, placeholder }: {
  label: string; text: string; update?: (value: string) => void; restore?: () => void
  error?: string; hint?: string; placeholder?: string
}) {
  const [feedback, setFeedback] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => { setFeedback(''); setCopied(false) }, [text])
  function format() {
    try { update?.(JSON.stringify(readDocument(text), null, 2)) }
    catch (e) { setFeedback(message(e)) }
  }
  async function copy() {
    try { await copyText(text); setCopied(true); setFeedback('') }
    catch (e) { setFeedback(message(e)) }
  }
  return <div className="json-editor">
    <div className="json-actions">
      <b>{label}</b><span className="spacer"/>
      {update && <Btn icon={AlignLeft} tone="link" onClick={format} disabled={!text.trim()}>格式化</Btn>}
      <Btn icon={copied ? Check : Copy} tone="link" onClick={copy} disabled={!text}>{copied ? '已复制' : '复制 JSON'}</Btn>
      {restore && <Btn icon={Undo2} tone="link" onClick={restore}>还原</Btn>}
    </div>
    <textarea aria-label={label} spellCheck={false} autoCapitalize="off" autoComplete="off" value={text}
      aria-invalid={!!error} onChange={e => update?.(e.target.value)} readOnly={!update}
      placeholder={placeholder} wrap="soft"/>
    {error || feedback ? <Notice tone="error">{error || feedback}</Notice> : hint && <small>{hint}</small>}
  </div>
}
