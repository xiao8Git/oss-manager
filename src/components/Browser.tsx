import { useEffect, useState } from 'react'
import {
  ArrowRight, Braces, Check, ChevronDown, ChevronRight, ChevronsUpDown, CircleAlert, CloudCog, Copy, Ellipsis, Folder,
  Globe, Info, ListTree, PencilLine, Plus, RefreshCw, Search, ShieldCheck, Star, Trash2, X
} from 'lucide-react'
import { formatTime, leaf, type Place, type Profile, type Bucket } from '../../shared/model'
import { providers } from '../../shared/providers'
import { call, copyText, message } from '../api'
import { sameBucket, samePlace, useRequest, type Settings, type Toast } from '../state'
import type { EditConnection } from './connections'
import type { Queue } from '../transfers'
import { Brand, BucketIcon } from './icons'
import { Btn, Empty, Field, IconButton, Menu, Modal, Notice, Spinner, type MenuItem } from './ui'
import { FilePane } from './FilePane'
import { DomainDialog } from './domains'
import { AclDialog } from './acl'
import { PolicyDialog } from './policy'
import { useFolders } from '../folders'

export type BrowserProps = {
  place: Place; profile: Profile; profiles: Profile[]; favorites: Place[]; favorite: (p: Place) => void
  removeFavorites: (match: (p: Place) => boolean) => void
  go: (p: Place, replace?: boolean) => void; open: (id: string) => void; manage: () => void
  edit: (v: EditConnection) => void; back?: () => void; forward?: () => void
  settings: Settings; update: (s: Partial<Settings>) => void; queue: Queue
  version: number; refresh: () => void; notify: Toast; active: boolean; sidebar: boolean; hideSidebar: () => void
}
type BucketOp = { kind: 'create' } | { kind: 'info' | 'delete'; bucket: Bucket }
export type PaneProps = BrowserProps & {
  buckets: Bucket[]
  bucket: Bucket
  bucketMenu: (bucket: Bucket) => MenuItem[]
  bucketInfo: (bucket: Bucket) => void
  manageDomains: () => void
  bucketAcl: () => void
}

function Tree({ root, browse, depth = 0 }: { root: Place; browse: BrowserProps; depth?: number }) {
  const { place, go, version } = browse
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  // Reveal a newly visited path, while letting people fold it without navigating away.
  useEffect(() => {
    setExpandedKeys(previous => Object.fromEntries(Object.entries(previous).filter(([key, open]) =>
      open || !place.prefix.startsWith(key))))
  }, [place.prefix])
  const listing = useFolders(root, version, Math.max(200, browse.settings.page))
  const folders = [...listing.keys]
  if (listing.next && sameBucket(root, place) && place.prefix.startsWith(root.prefix)) {
    const end = place.prefix.indexOf('/', root.prefix.length)
    const activeFolder = place.prefix.slice(0, end + 1)
    if (activeFolder && !folders.includes(activeFolder)) folders.unshift(activeFolder)
  }
  if (!folders.length && !listing.loading && !listing.next && !listing.error) return null
  return <div className={'tree-nodes' + (depth >= 5 ? ' deep' : '')}>{folders.map(key => {
    const child = { ...root, prefix: key }
    const inPath = sameBucket(root, place) && place.prefix.startsWith(key)
    const expanded = expandedKeys[key] ?? inPath
    return <div key={key}>
      <button type="button" title={key} className={'tree-row' + (samePlace(child, place) ? ' selected' : '')}
        onClick={() => go(child)}>
        <span className="tree-chevron" title={expanded ? '收起目录' : '展开目录'} onClick={e => {
          e.stopPropagation()
          setExpandedKeys(v => ({ ...v, [key]: !expanded }))
        }}>{expanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</span>
        <Folder size={15} strokeWidth={1.7}/><span className="ellipsis">{leaf(key)}</span>
      </button>
      {expanded && <Tree root={child} browse={browse} depth={depth + 1}/>}
    </div>
  })}
  {listing.loading ? <span className="tree-more">正在查找文件夹…</span> :
    (listing.next || listing.error) && <button className="tree-more" title={listing.error} onClick={listing.more}>
      {listing.error ? '目录加载失败，重试' : '加载更多文件夹'}</button>}
  </div>
}

function Sidebar({ browse, buckets, loading, create, menu, feedback }: {
  browse: BrowserProps; buckets: Bucket[]; loading: boolean; feedback?: string
  create: () => void; menu: (bucket: Bucket) => MenuItem[]
}) {
  const { place, profile, profiles, favorites, favorite, go, open, edit, manage } = browse
  const [query, setQuery] = useState('')
  const [foldFavorites, setFoldFavorites] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [choose, setChoose] = useState(false)
  useEffect(() => { setCollapsed(false); setQuery('') }, [place.bucket])
  const matches = buckets.filter(b => b.name.toLowerCase().includes(query.trim().toLowerCase()))
  return <aside className={'sidebar' + (browse.sidebar ? ' reveal' : '')}>
    <div className="picker">
      <button className="current-connection" onClick={() => setChoose(v => !v)} aria-label="切换连接" aria-expanded={choose}>
        <Brand provider={profile.provider} size={34}/>
        <span className="current-info"><strong className="ellipsis">{profile.name}</strong>
          <span><i className={'dot' + (feedback ? ' red' : loading ? ' grey' : '')}/>{profile.provider === 'local' ? '本地示例' : providers[profile.provider].name + ' ' + providers[profile.provider].product}</span>
        </span>
        <ChevronsUpDown size={15}/>
      </button>
      {choose && <>
        <button className="picker-mask" aria-label="关闭连接列表" onClick={() => setChoose(false)}/>
        <div className="picker-menu scroll" role="menu">
          {profiles.map(p => <button key={p.id} role="menuitem" onClick={() => { open(p.id); setChoose(false) }}>
            <Brand provider={p.provider} size={28}/><span className="ellipsis">{p.name}</span>
            {p.id === profile.id && <Check size={15} className="accent"/>}
          </button>)}
          <hr/>
          <button onClick={() => { setChoose(false); edit({}) }}><Plus size={16}/>新建连接</button>
          <button onClick={() => { setChoose(false); manage() }}><CloudCog size={16}/>连接管理</button>
        </div>
      </>}
    </div>
    <div className="side-scroll scroll">
      <div className="side-title">
        <button onClick={() => setFoldFavorites(v => !v)}>{foldFavorites ? <ChevronRight/> : <ChevronDown/>}我的收藏</button>
      </div>
      {!foldFavorites && <div className="favorites">
        {favorites.map((f, i) => <div key={i} className={'side-row' + (samePlace(place, f) ? ' chosen' : '')}>
          <button className="side-open" onClick={() => go(f)} title={(profiles.find(p => p.id === f.profileId)?.name || '') + ' · ' + f.bucket + '/' + f.prefix}>
            <Star size={15} fill="currentColor"/><span className="ellipsis">{f.prefix ? leaf(f.prefix) : f.bucket}</span>
          </button>
          <IconButton icon={X} label="取消收藏" className="side-action" onClick={() => favorite(f)} size={14}/>
        </div>)}
        {!favorites.length && <p className="side-empty">点击星标收藏桶或目录</p>}
      </div>}
      <div className="side-line"/>
      <div className="side-title bucket-title">
        <button title="查看存储桶列表" onClick={() => go({ profileId: profile.id, bucket: '', prefix: '' })}>
          <ChevronDown/>存储桶 <span>{buckets.length}</span>
        </button>
        {!profile.bucket && !profile.readOnly && <IconButton icon={Plus} label="新建存储桶" onClick={create}/>}
      </div>
      <div className="find-bucket input-icon">
        <Search size={15}/><input placeholder="搜索存储桶" aria-label="搜索存储桶" value={query} onChange={e => setQuery(e.target.value)}/>
        {query && <IconButton icon={X} label="清空搜索" size={14} onClick={() => setQuery('')}/>}
      </div>
      {loading && <Spinner/>}
      {feedback && <p className="side-empty danger-text">获取存储桶失败</p>}
      {!loading && !feedback && !matches.length && <p className="side-empty">{query ? '没有匹配的存储桶' : '暂无存储桶'}</p>}
      {matches.map(b => {
        const current = place.bucket === b.name
        const root = { profileId: profile.id, bucket: b.name, prefix: profile.prefix }
        const expanded = current && !collapsed
        return <div key={b.name} className="tree-group">
          <div className={'side-row' + (current ? ' chosen' : '')}>
            <button className="side-open" title={b.name} onClick={() => { go(root); setCollapsed(false) }}>
              <span className="tree-chevron" onClick={e => { if (current) { e.stopPropagation(); setCollapsed(c => !c) } }}>
                {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
              </span>
              <BucketIcon size={17}/><span className="ellipsis">{b.name}</span>
            </button>
            <Menu items={menu(b)}>{show => <IconButton icon={Ellipsis} className="side-action" label={'管理 ' + b.name} onClick={show} size={16}/>}</Menu>
          </div>
          {expanded && <Tree root={root} browse={browse}/>}
        </div>
      })}
    </div>
    <div className="side-bottom">
      <span><i className={'dot' + (feedback ? ' red' : loading ? ' grey' : '')}/>{feedback ? '连接异常' : loading ? '连接中' : '已连接'}</span>
      <span className="ellipsis">{profile.provider === 'local' ? '本机存储' : profile.region}</span>
      <IconButton icon={profile.provider === 'local' ? CloudCog : PencilLine} size={16}
        label={profile.provider === 'local' ? '管理连接' : '编辑当前连接'}
        onClick={() => profile.provider === 'local' ? manage() : edit({ profile })}/>
    </div>
  </aside>
}

export function Browser(props: BrowserProps) {
  const { place, profile, go, notify, favorite, favorites, removeFavorites, back, forward } = props
  const [revision, setRevision] = useState(0)
  const [op, setOp] = useState<BucketOp>()
  const [domainBucket, setDomainBucket] = useState<Bucket>()
  const [aclBucket, setAclBucket] = useState<Bucket>()
  const [policyBucket, setPolicyBucket] = useState<Bucket>()
  const reload = () => setRevision(n => n + 1)
  const { data, loading, error, updateData } = useRequest(
    signal => call('buckets', { profileId: profile.id }, signal), [profile, revision])
  const buckets = data || []
  const current = buckets.find(x => x.name === place.bucket)
  function menu(b: Bucket): MenuItem[] {
    const p = { profileId: profile.id, bucket: b.name, prefix: profile.prefix }
    return [
      { label: '存储桶详情', icon: Info, action: () => setOp({ kind: 'info', bucket: b }) },
      ...(profile.provider !== 'local' ? [
        { label: '自定义域名', icon: Globe, action: () => setDomainBucket(b) },
        { label: '桶 ACL', icon: ShieldCheck, action: () => setAclBucket(b) },
        { label: '桶策略 JSON', icon: Braces, action: () => setPolicyBucket(b) }
      ] : []),
      { label: favorites.some(f => samePlace(f, p)) ? '取消收藏' : '收藏存储桶', icon: Star, action: () => favorite(p) },
      { label: '复制桶名称', icon: Copy, action: () => copyText(b.name).then(() => notify('已复制桶名称'), e => notify(message(e), 'error')) },
      ...(!profile.bucket && !profile.readOnly ? [{ label: '删除存储桶', icon: Trash2, divider: true, danger: true, action: () => setOp({ kind: 'delete', bucket: b }) }] : [])
    ]
  }
  const create = () => setOp({ kind: 'create' })
  const home = () => go({ profileId: profile.id, bucket: '', prefix: '' })
  return <>
    {props.sidebar && <div className="sidebar-mask" onClick={props.hideSidebar}/>}
    <Sidebar browse={props} buckets={buckets} create={create} menu={menu} loading={loading} feedback={error}/>
    {loading ? <main className="file-pane"><Spinner label="正在获取存储桶…"/></main> :
      error ? <main className="file-pane"><Empty icon={CircleAlert} title="无法列出存储桶" description={error}>
        <div className="row"><Btn icon={RefreshCw} onClick={reload}>重试</Btn>
          {profile.provider !== 'local' && <Btn onClick={() => props.edit({ profile })}>编辑连接</Btn>}</div>
      </Empty></main> :
      place.bucket && current ? <FilePane key={JSON.stringify(place)} {...props} buckets={buckets} bucket={current}
        manageDomains={() => setDomainBucket(current)} bucketAcl={() => setAclBucket(current)}
        bucketMenu={menu} bucketInfo={bucket => setOp({ kind: 'info', bucket })}/> :
      <main className="page scroll bucket-page">
        <div className="page-heading">
          <div><h1>存储桶</h1><p>{profile.name}{profile.readOnly && ' · 只读'} · 共 {buckets.length} 个存储桶</p></div>
          <div className="row">
            <IconButton label="后退" icon={ArrowRight} className="reverse" onClick={back} disabled={!back}/>
            <IconButton label="前进" icon={ArrowRight} onClick={forward} disabled={!forward}/>
            <IconButton label="刷新存储桶" icon={RefreshCw} onClick={reload}/>
            {!profile.bucket && !profile.readOnly && <Btn icon={Plus} tone="primary" onClick={create}>新建存储桶</Btn>}
          </div>
        </div>
        {place.bucket && !current && <Notice tone="warn">未找到所选存储桶，请重新选择。</Notice>}
        {!buckets.length ? <Empty icon={ListTree} title="暂无存储桶" description={profile.readOnly ? '请检查当前账号的访问权限。' : '请先创建存储桶，或检查当前账号的访问权限。'}/> :
          <div className="bucket-list">{buckets.map(b => <div key={b.name}>
            <button onClick={() => go({ profileId: profile.id, bucket: b.name, prefix: profile.prefix })}>
              <span className="bucket-block"><BucketIcon size={21}/></span><strong className="ellipsis">{b.name}</strong>
              <span>{b.region}</span><span>{formatTime(b.created)}</span>
            </button>
            <Menu items={menu(b)}>{show => <IconButton label={b.name + ' 更多操作'} icon={Ellipsis} onClick={show}/>}</Menu>
          </div>)}</div>}
      </main>}
    {domainBucket && <DomainDialog bucket={domainBucket} profile={profile} close={() => setDomainBucket(undefined)}
      saved={access => {
        updateData(bs => bs.map(b => b.name === domainBucket.name ? { ...b, access } : b))
        setDomainBucket(undefined)
        notify(access.domains.length ? '已保存访问域名' : '已恢复默认服务域名')
      }}/>}
    {aclBucket && <AclDialog profile={profile} target={{ profileId: profile.id, bucket: aclBucket.name, scope: 'bucket' }}
      openPolicy={() => setPolicyBucket(aclBucket)} close={() => setAclBucket(undefined)}/>}
    {policyBucket && <PolicyDialog profile={profile} bucket={policyBucket.name} close={() => setPolicyBucket(undefined)}/>}
    {op && <BucketDialog op={op} profile={profile} close={() => setOp(undefined)} changed={name => {
      if (op.kind === 'delete') {
        removeFavorites(f => f.profileId === profile.id && f.bucket === op.bucket.name)
        if (place.bucket === op.bucket.name) home()
        notify('存储桶已删除')
      } else if (name) {
        go({ profileId: profile.id, bucket: name, prefix: '' })
        notify('存储桶已创建')
      }
      setOp(undefined); reload()
    }}/>}
  </>
}

function BucketDialog({ op, profile, close, changed }: {
  op: BucketOp; profile: Profile; close: () => void; changed: (name?: string) => void
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const spec = providers[profile.provider]
  if (op.kind === 'info') {
    const bucket = op.bucket
    return <Modal title="存储桶详情" onClose={close} width={500} footer={<Btn onClick={close}>关闭</Btn>}>
      <dl className="details">
        <dt>名称</dt><dd>{bucket.name}</dd>
        <dt>所属连接</dt><dd>{profile.name}</dd>
        <dt>服务商</dt><dd>{spec.name} {spec.product}</dd>
        <dt>地域</dt><dd>{bucket.region}</dd>
        <dt>创建时间</dt><dd>{formatTime(bucket.created)}</dd>
        <dt>管理地址</dt><dd>{profile.endpoint || spec.endpoint(bucket.region) || '本机存储'}</dd>
        {profile.provider !== 'local' && <><dt>默认访问域名</dt><dd>{bucket.access?.preferred || '默认服务域名'}</dd></>}
        <dt>起始目录</dt><dd>/{profile.prefix}</dd>
      </dl>
    </Modal>
  }
  const creating = op.kind === 'create'
  const allowed = !!name.trim() && (creating || name === op.bucket.name)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !allowed) return
    setBusy(true)
    try {
      await call(creating ? 'createBucket' : 'deleteBucket', { profileId: profile.id, bucket: name.trim() })
      changed(name.trim())
    } catch (e) { setError(message(e)); setBusy(false) }
  }
  return <Modal title={creating ? '新建存储桶' : '删除存储桶'} onClose={close} busy={busy} footer={<>
    <Btn disabled={busy} onClick={close}>取消</Btn>
    <Btn tone={creating ? 'primary' : 'danger'} disabled={!allowed || busy} type="submit" form="change-bucket">
      {busy ? '处理中…' : creating ? '创建' : '删除存储桶'}</Btn>
  </>}>
    <form className="stack" id="change-bucket" onSubmit={submit}>
      {op.kind === 'delete' ? <Notice tone="warn">仅可删除空桶，操作无法撤销。请输入 <b>{op.bucket.name}</b> 确认。</Notice> :
        <div className="muted-row"><Brand provider={profile.provider} size={28}/>{profile.name} · {profile.region}</div>}
      <Field label="存储桶名称" hint={creating ? (profile.provider === 'tencent' ? '请包含 APPID，例如 example-1250000000。' : '使用小写字母、数字和短横线，长度为 3–63 个字符。') : undefined}>
        <input data-focus value={name} onChange={e => setName(e.target.value)} placeholder={creating ? '例如 project-assets' : '输入完整桶名'} disabled={busy}/>
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
    </form>
  </Modal>
}
