import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDownUp, CircleHelp, FolderOpen, Plus, Settings, Unplug, CloudCog, PanelLeft
} from 'lucide-react'
import { localId, type Place, type Profile, type Startup } from '../shared/model'
import { call, message } from './api'
import { mac } from './platform'
import { initialSettings, samePlace, useLatest, useSaved, type Favorite, type Settings as Prefs, type Tab } from './state'
import { Btn, Empty, IconButton, Spinner, useToast } from './components/ui'
import { ConnectionDialog, Connections, ForgetDialog, type EditConnection } from './components/connections'
import { Help, Preferences } from './components/preferences'
import { TransferPage } from './components/transfer-view'
import { useTransfers } from './transfers'
import { Browser } from './components/Browser'
import { UpdateBadge, UpdateDialog, useUpdates } from './components/updates'
import { isNewer, stableVersion } from '../shared/updates'

const home: Place = { profileId: localId, bucket: 'design-assets', prefix: '' }
const firstFavorites = [{ ...home, prefix: '品牌资源/' }, { ...home, prefix: '网站素材/' }]
const tabs = [
  ['objects', '文件浏览', FolderOpen],
  ['connections', '连接管理', CloudCog],
  ['transfers', '传输列表', ArrowDownUp]
] as const

export function App() {
  const [start, setStart] = useState<Startup>()
  const [error, setError] = useState('')
  const launch = () => {
    setError('')
    call('init', undefined).then(setStart, e => setError(message(e)))
  }
  useEffect(launch, [])
  if (start) return <Workspace initial={start}/>
  return <div className="boot">{error ? <Empty title="无法启动" description={error} icon={Unplug}>
    <Btn onClick={launch}>重试</Btn></Empty> : <Spinner label="正在打开工作区…"/>}</div>
}

function Workspace({ initial }: { initial: Startup }) {
  const { notify, popup } = useToast()
  const [profiles, setProfiles] = useState(initial.profiles)
  const [tab, setTab] = useState<Tab>('objects')
  const [last, setLast] = useSaved('location', initial.preferences?.last || home)
  const [favorites, setFavorites] = useSaved<Favorite[]>('favorites', initial.preferences?.favorites || firstFavorites)
  const [settings, setSettings] = useSaved('settings', initial.preferences?.settings || initialSettings)
  const [dark, setDark] = useState(false)
  const [prefDialog, setPrefDialog] = useState<'help' | 'settings'>()
  const [connection, setConnection] = useState<EditConnection>()
  const [forget, setForget] = useState<Profile>()
  const [history, setHistory] = useState(() => ({
    entries: [profiles.some(p => p.id === last.profileId) ? last : home], index: 0
  }))
  const [sidebar, setSidebar] = useState(false)
  const [version, setVersion] = useState(0)
  const place = history.entries[history.index]
  const profile = profiles.find(p => p.id === place.profileId) || profiles[0]
  const active = useLatest(place)
  const timer = useRef<number | undefined>(undefined)
  const refresh = useCallback(() => setVersion(v => v + 1), [])
  const queue = useTransfers(settings.parallel, notify, target => {
    if (target.profileId === active.current.profileId && target.bucket === active.current.bucket) {
      clearTimeout(timer.current)
      timer.current = window.setTimeout(refresh, 170)
    }
  })

  const updates = useUpdates(initial, settings, queue.active)
  useEffect(() => {
    const current = initial.updates.current
    if (initial.desktop && stableVersion.test(current)) {
      if (settings.lastVersion && isNewer(current, settings.lastVersion)) notify('已更新到 CloudDock v' + current)
      setSettings(prev => ({ ...prev, lastVersion: current,
        skippedVersion: prev.skippedVersion && isNewer(prev.skippedVersion, current) ? prev.skippedVersion : undefined }))
    }
    if (initial.warnings.length) notify(initial.warnings[0], 'error')
    setFavorites(f => f.filter(p => initial.profiles.some(prof => prof.id === p.profileId)))
  }, [])
  useEffect(() => { setLast(place); setSidebar(false) }, [place])
  useEffect(() => {
    if (!mac) return
    const fromMenu = (event: Event) => {
      if (document.querySelector('dialog[open]')) return
      const action = (event as CustomEvent).detail
      if (action === 'settings' || action === 'help') setPrefDialog(action)
      if (action === 'connection') setConnection({})
      if (action === 'updates') void updates.check()
    }
    window.addEventListener('clouddock:menu', fromMenu)
    return () => window.removeEventListener('clouddock:menu', fromMenu)
  }, [updates.check])
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = settings.theme === 'system' ? (query.matches ? 'dark' : 'light') : settings.theme
      setDark(document.documentElement.dataset.theme === 'dark')
    }
    apply()
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [settings.theme])
  useEffect(() => {
    if (!initial.desktop) return
    void call('preferences', { last: place, favorites, settings, dark }).catch(e => notify(message(e), 'error'))
  }, [favorites, settings, place, dark, initial.desktop, notify])
  useEffect(() => {
    const prevent = (event: DragEvent) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault() }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => { window.removeEventListener('dragover', prevent); window.removeEventListener('drop', prevent) }
  }, [])
  const update = (value: Partial<Prefs>) => setSettings(s => ({ ...s, ...value }))
  function go(next: Place, replace = false) {
    const p = profiles.find(p => p.id === next.profileId)
    if (!p) { notify('该连接已移除。', 'error'); return }
    setTab('objects')
    setSidebar(false)
    if (samePlace(place, next)) return
    setHistory(h => {
      const entries = h.entries.slice(0, h.index + (replace ? 0 : 1)).concat(next).slice(-80)
      return { entries, index: entries.length - 1 }
    })
  }
  function open(id: string) {
    const p = profiles.find(x => x.id === id)
    if (!p) return
    const previous = history.entries.slice(0, history.index + 1).reverse().find(x => x.profileId === id)
    go(previous || { profileId: id, bucket: p.bucket, prefix: p.prefix })
  }
  function saved(p: Profile) {
    setProfiles(all => all.filter(a => a.id !== p.id).concat(p))
    setHistory({ entries: [{ profileId: p.id, bucket: p.bucket, prefix: p.prefix }], index: 0 })
    if (connection?.profile) setFavorites(f => f.filter(x => x.profileId !== p.id || ((!p.bucket || x.bucket === p.bucket) && x.prefix.startsWith(p.prefix))))
    setTab('objects')
    setConnection(undefined)
    notify('已连接到 ' + p.name)
  }
  function removed() {
    if (!forget) return
    setProfiles(all => all.filter(x => x.id !== forget.id))
    setFavorites(f => f.filter(x => x.profileId !== forget.id))
    setHistory({ entries: [profile.id === forget.id ? { ...home, bucket: '' } : place], index: 0 })
    setForget(undefined)
    notify('已从本机移除连接')
  }
  function favorite(next: Favorite) {
    const selected = favorites.some(f => samePlace(f, next))
    setFavorites(selected ? favorites.filter(f => !samePlace(f, next)) : [...favorites, next])
    notify(selected ? '已取消收藏' : '已添加到收藏')
  }
  const close = () => setPrefDialog(undefined)
  return <div className={'app' + (settings.compact ? ' compact' : '')}>
    <header className="topbar">
      <div className="wordmark"><img src="/mark.svg" alt="" width="32" height="32"/><strong>CloudDock</strong></div>
      {tab === 'objects' && <IconButton className="mobile-nav" label="显示存储桶" icon={PanelLeft} onClick={() => setSidebar(!sidebar)}/>}
      <nav>{tabs.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} title={label}
        aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
        <Icon size={17} strokeWidth={1.9}/><span>{label}</span>
        {id === 'transfers' && queue.active > 0 && <b>{queue.active}</b>}
      </button>)}</nav>
      <div className="spacer"/>
      <div className="app-tools">
        <UpdateBadge updates={updates}/>
        {tab !== 'connections' && <Btn icon={Plus} className="connect-btn" aria-label="新建连接" onClick={() => setConnection({})}><span>新建连接</span></Btn>}
        <span className="divider"/>
        <IconButton icon={CircleHelp} label="使用帮助" size={19} onClick={() => setPrefDialog('help')}/>
        <IconButton icon={Settings} label="偏好设置" size={19} onClick={() => setPrefDialog('settings')}/>
      </div>
    </header>
    <div className="browser-wrap" hidden={tab !== 'objects'}>
      <Browser key={profile.id} {...{ place, profile, profiles, favorites, favorite, go, open, settings, update,
        queue, version, refresh, notify, sidebar }}
        active={tab === 'objects'} hideSidebar={() => setSidebar(false)}
        removeFavorites={match => setFavorites(a => a.filter(x => !match(x)))}
        manage={() => setTab('connections')} edit={setConnection}
        back={history.index > 0 ? () => setHistory(h => ({ ...h, index: h.index - 1 })) : undefined}
        forward={history.index < history.entries.length - 1 ? () => setHistory(h => ({ ...h, index: h.index + 1 })) : undefined}/>
    </div>
    {tab === 'connections' && <Connections profiles={profiles} current={profile} open={open} edit={setConnection} forget={setForget}/>}
    {tab === 'transfers' && <TransferPage queue={queue} browse={p => p ? go(p) : setTab('objects')}/>}
    {prefDialog === 'settings' && <Preferences {...{ settings, update, close }} desktop={initial.desktop}
      updates={updates.state} check={() => { close(); void updates.check() }}/>}
    <UpdateDialog updates={updates} skip={skippedVersion => update({ skippedVersion })}/>
    {prefDialog === 'help' && <Help close={close}/>}
    {connection && <ConnectionDialog value={connection} canRemember={initial.canRemember} saved={saved} close={() => setConnection(undefined)}/>}
    {forget && <ForgetDialog profile={forget} removed={removed} close={() => setForget(undefined)}/>}
    {popup}
  </div>
}
