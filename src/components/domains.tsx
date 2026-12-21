import { useRef, useState } from 'react'
import { Globe, Plus, Server, Trash2 } from 'lucide-react'
import type { AccessDomain, Bucket, DomainSettings, Profile } from '../../shared/model'
import { normalizeDomain, normalizedSettings, objectAddress } from '../../shared/domains'
import { isS3, providers } from '../../shared/providers'
import { call, message } from '../api'
import { Btn, CheckBox, IconButton, Modal, Notice } from './ui'

type Row = AccessDomain & { id: number }
export function DomainDialog({ bucket, profile, close, saved }: {
  bucket: Bucket; profile: Profile; close: () => void; saved: (value: DomainSettings) => void
}) {
  const existing = bucket.access?.domains || []
  const [rows, setRows] = useState<Row[]>(() => existing.length
    ? existing.map((d, id) => ({ ...d, id })) : [{ id: 0, origin: '', pathStyle: false }])
  const [selected, setSelected] = useState(existing.length ? existing.findIndex(x => x.origin === bucket.access?.preferred) : 0)
  const next = useRef(Math.max(1, existing.length))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const spec = providers[profile.provider]
  const allowPath = isS3(profile.provider)
  const set = (id: number, patch: Partial<AccessDomain>) => {
    setError('')
    setRows(r => r.map(row => row.id === id ? { ...row, ...patch } : row))
  }
  function add() {
    const id = next.current++
    if (!rows.length) setSelected(id)
    setRows([...rows, { id, origin: '', pathStyle: false }])
    setError('')
    requestAnimationFrame(() => document.getElementById('domain-' + id)?.focus())
  }
  function example(row: Row) {
    try {
      return objectAddress({ ...row, origin: normalizeDomain(row.origin) }, bucket.name, 'images/example.jpg')
    } catch { return row.origin.trim() ? '请使用域名或域名加端口，不包含路径。' : '例如 https://files.example.com' }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')
    try {
      const settings = normalizedSettings(profile.provider, {
        domains: rows.filter(row => row.id === selected || row.id < existing.length || row.origin.trim()),
        preferred: rows.find(row => row.id === selected)?.origin || ''
      })
      setBusy(true)
      saved(await call('setDomains', { profileId: profile.id, bucket: bucket.name, ...settings }))
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  return <Modal title="自定义域名" onClose={close} busy={busy} width={610} footer={<>
    {error && <Notice tone="error">{error}</Notice>}
    <Btn disabled={busy} onClick={close}>取消</Btn>
    <Btn type="submit" form="domains" tone="primary" disabled={busy}>{busy ? '保存中…' : '保存设置'}</Btn>
  </>}>
    <form className="stack" id="domains" onSubmit={submit}>
      <div className="access-target"><Globe size={18}/><strong>{bucket.name}</strong><small>{spec.name} · {bucket.region}</small></div>
      <div className="domain-heading"><b>默认访问域名</b>
        <Btn tone="link" icon={Plus} disabled={busy || rows.length >= 20} onClick={add}>添加域名</Btn>
      </div>
      <div className="domain-rows" role="radiogroup" aria-label="默认访问域名">
        <label className={'domain-row' + (selected === -1 ? ' chosen' : '')}>
          <input type="radio" name="preferred" disabled={busy} checked={selected === -1} onChange={() => setSelected(-1)}/>
          <Server size={16}/>默认服务域名<small className="ellipsis">{profile.endpoint || spec.endpoint(bucket.region)}</small>
        </label>
        {rows.map((row, i) => <div key={row.id} className={'domain-row' + (row.id === selected ? ' chosen' : '')}>
          <input type="radio" name="preferred" aria-label={'将域名 ' + (i + 1) + ' 设为默认'} checked={row.id === selected}
            onChange={() => setSelected(row.id)} disabled={busy}/>
          <div className="domain-edit">
            <input id={'domain-' + row.id} aria-label={'自定义域名 ' + (i + 1)} data-focus={i === 0 ? '' : undefined}
              autoComplete="off" spellCheck={false} maxLength={512} placeholder="https://files.example.com"
              disabled={busy} value={row.origin} onChange={e => set(row.id, { origin: e.target.value })}/>
            {allowPath && <CheckBox checked={row.pathStyle} disabled={busy}
              onChange={e => set(row.id, { pathStyle: e.target.checked })}>路径中包含桶名（Path Style）</CheckBox>}
            <small>{example(row)}</small>
          </div>
          <IconButton icon={Trash2} label={'移除域名 ' + (i + 1)} disabled={busy} onClick={() => {
            setRows(rows.filter(r => r.id !== row.id))
            if (selected === row.id) setSelected(-1)
            setError('')
          }}/>
        </div>)}
      </div>
      <p className="access-note">请先在服务商侧绑定可信域名并配置证书。省略协议时使用 HTTPS。
        {allowPath && '域名直连一个桶时不勾选路径选项，网关要求带桶名时请勾选。'}
        仅影响本桶的访问和签名链接，管理连接保持不变。{profile.remembered ? '配置随连接加密保存在本机。' : '此连接的设置仅在本次会话有效。'}</p>
      {rows.some(r => /^http:\/\//i.test(r.origin.trim())) && <Notice tone="warn">HTTP 链接未加密。请仅在可信网络内使用，优先选择 HTTPS。</Notice>}
    </form>
  </Modal>
}
