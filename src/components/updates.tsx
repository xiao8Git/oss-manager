import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CircleArrowUp, CircleCheck, Download, ExternalLink, RefreshCw, RotateCw } from 'lucide-react'
import { formatSize, type Settings, type Startup } from '../../shared/model'
import { releasesPage, updating, type UpdateAction, type UpdateState } from '../../shared/updates'
import { call, message } from '../api'
import { useLatest } from '../state'
import { Btn, Modal, Notice, Spinner } from './ui'

const day = 24 * 60 * 60 * 1000

export function useUpdates(initial: Startup, settings: Settings, transferCount: number) {
  const [state, setState] = useState(initial.updates)
  const [visible, show] = useState(updating(state.phase))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  const command = useRef(0)
  const latest = useLatest(state)
  const automatic = !!state.platform && settings.autoUpdate !== false
  const enabled = useLatest(automatic)

  const request = useCallback(async (input: UpdateAction) => {
    const id = ++command.current
    setError('')
    try {
      const result = await call('updates', input)
      if (command.current === id && input.action !== 'open') setState(result)
      return result
    } catch (e) { if (command.current === id) setError(message(e)) }
  }, [])
  const check = useCallback(async (manual = true) => {
    if (manual) { show(true); setPending(false) }
    if (active.current || updating(latest.current.phase)) return
    if (!manual && latest.current.checked && Date.now() - latest.current.checked < 60000) return
    active.current = true
    setState({ phase: 'checking', current: latest.current.current, platform: latest.current.platform })
    try {
      const result = await request({ action: 'check' })
      if (!result) setState(prev => ({ ...prev, phase: 'error' }))
      if (!manual && enabled.current && result?.phase === 'available') setPending(true)
    } finally { active.current = false }
  }, [request, latest, enabled])

  useEffect(() => {
    if (!automatic) return
    const startup = window.setTimeout(() => { void check(false) }, 5000)
    const recurring = window.setInterval(() => { void check(false) }, day)
    return () => { clearTimeout(startup); clearInterval(recurring) }
  }, [automatic, check])

  // Never steal focus from an editor or a transfer confirmation.
  useEffect(() => {
    if (!pending) return
    if (visible || !automatic || state.version === settings.skippedVersion) { setPending(false); return }
    if (transferCount) return
    const prompt = () => {
      if (document.hidden || document.querySelector('dialog[open], [role=menu]')) return
      setPending(false)
      show(true)
    }
    prompt()
    const id = window.setInterval(prompt, 1000)
    return () => clearInterval(id)
  }, [pending, automatic, visible, state.version, transferCount, settings.skippedVersion])

  const busy = updating(state.phase)
  useEffect(() => {
    if (!busy) return
    let disposed = false
    let timer: number
    const poll = async () => {
      // A late status response must not undo a cancellation or retry.
      const id = command.current
      try {
        const result = await call('updates', { action: 'status' })
        if (!disposed && command.current === id) { setState(result); setError('') }
      } catch {
        // The installer closes the local server when it takes over.
        if (!disposed && command.current === id && latest.current.phase !== 'installing') setError('正在重新连接本机更新服务…')
      }
      if (!disposed) timer = window.setTimeout(poll, 350)
    }
    timer = window.setTimeout(poll, 250)
    return () => { disposed = true; clearTimeout(timer) }
  }, [busy, latest])

  function open() { setPending(false); setError(''); show(true) }
  function close() { if (!busy) { show(false); setError('') } }
  const badge = state.phase === 'available' && settings.skippedVersion !== state.version
  return { state, error, visible, badge, open, close, check, request, transferCount, desktop: initial.desktop }
}
type Updates = ReturnType<typeof useUpdates>

function Progress({ state }: { state: UpdateState }) {
  const size = state.size || 1
  const received = state.received || 0
  const pct = Math.min(100, Math.floor(received * 100 / size))
  return <div className="update-progress">
    <div><strong>{state.phase === 'downloading' ? '正在下载' : state.phase === 'verifying' ? '正在验证安装包' : '正在准备重启'}</strong>
      <span>{pct}%</span></div>
    <progress aria-label="下载更新进度" max={size} value={received}/>
    <small>{formatSize(received)} / {formatSize(size)}</small>
  </div>
}

export function UpdateDialog({ updates, skip }: { updates: Updates; skip: (version: string) => void }) {
  const { state, visible, close, check, request, transferCount, desktop, error } = updates
  const { phase, current, version, platform, notes, date, size } = state
  const busy = updating(phase)
  const [sending, setSending] = useState(false)
  if (!visible) return null
  const available = phase === 'available' && !!version
  const installable = available && !!size && !!platform
  const title = busy ? '正在更新 CloudDock' : available ? '发现新版本' : '检查更新'
  const page = desktop
    ? <Btn tone="link" icon={ExternalLink} onClick={() => request({ action: 'open' })}>查看发布页</Btn>
    : <a className="btn link" href={releasesPage + '/latest'} target="_blank" rel="noreferrer"><ExternalLink size={15}/>查看发布页</a>
  async function submit(input: UpdateAction) {
    if (sending) return
    setSending(true)
    try { await request(input) } finally { setSending(false) }
  }
  return <Modal title={title} width={504} className="update-dialog" busy={busy || sending} onClose={close} footer={<>
    {available && platform && <Btn tone="link" disabled={sending} onClick={() => { skip(version); close() }}>跳过此版本</Btn>}
    <span className="spacer"/>
    {busy ? phase === 'downloading'
      ? <Btn disabled={sending} onClick={() => submit({ action: 'cancel' })}>取消下载</Btn>
      : <span className="muted-row"><RotateCw className="spin" size={15}/>请稍候…</span>
      : <>
        <Btn disabled={sending} onClick={close}>{available && platform ? '稍后提醒' : '关闭'}</Btn>
        {installable && <Btn icon={Download} tone="primary" disabled={sending || !!transferCount}
          onClick={() => submit({ action: 'install', version, confirmed: true })}>一键更新</Btn>}
        {phase === 'error' && <Btn icon={RefreshCw} tone="primary" onClick={() => check()}>重新检查</Btn>}
      </>}
  </>}>
    <div className="stack update-content">
      {phase === 'checking' ? <Spinner label="正在检查 GitHub 正式版…"/> :
        <div className="update-product">
          <img src="/mark.svg" alt="" width={46} height={46}/>
          <div><strong>CloudDock</strong>
            <div className="update-versions"><span>当前 v{current}</span>
              {version && <><ArrowRight size={14}/><b>v{version}</b></>}</div>
          </div>
          {phase === 'current' && <CircleCheck size={24} className="update-done"/>}
        </div>}
      {phase === 'current' && <Notice tone="success">当前没有更新的正式版。</Notice>}
      {busy && <Progress state={state}/>}
      {available && <>
        <section className="update-notes">
          <div><strong>更新说明</strong>{date && <small>{date}</small>}</div>
          <p>{notes || '发布者未填写更新说明，可在 GitHub 发布页查看详情。'}</p>
        </section>
        {installable && (transferCount
          ? <Notice tone="warn">还有 {transferCount} 个传输任务。请在任务完成或取消后更新。</Notice>
          : <Notice>安装包校验通过后会自动重启。已保存的连接和偏好设置将保留，临时连接需重新登录。</Notice>)}
        {!platform && <Notice>请从发布页下载新版。{desktop ? '当前运行方式不支持原位更新。' : '浏览器版需要手动更新本机服务。'}</Notice>}
      </>}
      {(error || state.message) && <Notice tone={!error && state.message === '已取消下载。' ? 'info' : 'error'}>
        {error || state.message}</Notice>}
      {!busy && phase !== 'checking' && <div className="update-meta">
        <small>{size ? (platform === 'win' ? 'Windows x64' : 'macOS Universal') + ' · ' + formatSize(size) : 'GitHub Releases'}</small>
        {page}
      </div>}
    </div>
  </Modal>
}

export function UpdateBadge({ updates }: { updates: Updates }) {
  if (!updates.badge) return null
  return <Btn icon={CircleArrowUp} tone="flat" className="update-badge" aria-label="查看新版本"
    title={'发现新版本 v' + updates.state.version} onClick={updates.open}><span>新版本</span></Btn>
}
