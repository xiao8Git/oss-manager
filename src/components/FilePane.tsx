import { useEffect, useMemo, useRef, useState, type MouseEvent, type DragEvent } from 'react'
import {
  ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpDown, ArrowUpFromLine,
  ChevronDown, ChevronLeft, ChevronRight, CircleAlert, ClipboardCopy, Copy, Ellipsis, Eye, FileSearch,
  FolderInput, FolderOpen, FolderPlus, Folders, Grid2x2, Info, Link2, List, ListFilter,
  FileType, Globe, MapPin, PencilLine, RefreshCw, Search, ShieldCheck, Star, TableProperties, Trash2, UploadCloud, X
} from 'lucide-react'
import { formatSize, formatTime, leaf, parentOf, type ObjectItem } from '../../shared/model'
import { call, copyText, message } from '../api'
import { mac } from '../platform'
import { objectPath, samePlace, storageName, useRequest } from '../state'
import { droppedFiles, pickedFiles, type LocalFile } from '../transfers'
import type { PaneProps } from './Browser'
import { BucketIcon, ItemIcon } from './icons'
import { Btn, Empty, IconButton, Menu, Popup, Spinner, type MenuItem, type PopupProps } from './ui'
import { ObjectDialog, type ActionState, type ObjectAction } from './object-dialogs'
import { directoryAttrs, UploadDialog } from './transfer-view'
import { PathBar } from './PathBar'

type Sort = 'key' | 'size' | 'storageClass' | 'modified'
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
function sorted(items: ObjectItem[], field: Sort, descending: boolean) {
  return [...items].sort((a, b) => {
    if (a.folder !== b.folder) return a.folder ? -1 : 1
    const av = a[field], bv = b[field]
    const value = typeof av === 'number' && typeof bv === 'number' ? av - bv : collator.compare(String(av || ''), String(bv || ''))
    return (descending ? -1 : 1) * value || collator.compare(a.key, b.key)
  })
}
function nameFrom(x: ObjectItem, prefix: string) { return x.key.slice(prefix.length).replace(/\/$/, '') }

export function FilePane(pane: PaneProps) {
  const { place, profile, bucket, bucketMenu, bucketInfo, profiles, go, notify, favorites, favorite,
    settings, update, version, refresh, active, queue, removeFavorites } = pane
  const { prefix } = place
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [recursive, setRecursive] = useState(false)
  const [foldersFirst, setFoldersFirst] = useState(true)
  const [slow, setSlow] = useState(false)
  const [cursors, setCursors] = useState<string[]>([])
  const [sort, setSort] = useState<Sort>('key')
  const [desc, setDesc] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [action, setAction] = useState<ActionState>()
  const [files, setFiles] = useState<LocalFile[]>()
  const [contextMenu, setContextMenu] = useState<Omit<PopupProps, 'close'>>()
  const [editing, setEditing] = useState(false)
  const [drag, setDrag] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const check = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const anchor = useRef<number | null>(null)

  useEffect(() => {
    if (query === search) return
    const handle = setTimeout(() => { setSearch(query); setCursors([]) }, 280)
    return () => clearTimeout(handle)
  }, [query, search])
  useEffect(() => { setCursors([]) }, [settings.page])
  const cursor = cursors.at(-1)
  const listing = useRequest(signal => call('list', { ...place, search, recursive, foldersFirst, limit: settings.page, cursor }, signal),
    [search, recursive, foldersFirst, settings.page, cursor, version, profile])
  useEffect(() => {
    setSlow(false)
    if (!foldersFirst || !listing.loading) return
    const timer = setTimeout(() => setSlow(true), 1500)
    return () => clearTimeout(timer)
  }, [listing.loading, foldersFirst, cursor, search, recursive, settings.page])
  const changeGrouping = () => { setFoldersFirst(!foldersFirst); setCursors([]) }
  const next = listing.data?.next
  const repeated = !!next && cursors.includes(next)
  const items = useMemo(() => sorted(listing.data?.objects || [], sort, desc), [listing.data, sort, desc])
  const selectedKeys = useMemo(() => new Set(selected), [selected])
  const chosen = items.filter(x => selectedKeys.has(x.key))
  const all = chosen.length > 0 && chosen.length === items.length
  const dirs = items.filter(i => i.folder).length
  const bytes = items.reduce((n, x) => n + x.size, 0)
  const grid = settings.view === 'grid'
  const root = { ...place, prefix: profile.prefix }
  const saved = favorites.some(x => samePlace(root, x))
  const local = profile.provider === 'local'
  const { readOnly } = profile
  const clear = () => { setSelected([]); anchor.current = null }
  const toggleAll = () => all ? clear() : setSelected(items.map(x => x.key))
  const parent = () => go({ ...place, ...(prefix === profile.prefix ? { bucket: '', prefix: '' } : { prefix: parentOf(prefix) }) })
  const open = (x: ObjectItem) => x.folder ? go({ ...place, prefix: x.key }) : show('preview', [x])
  const show = (kind: ObjectAction, values = chosen) => setAction({ kind, items: values })
  const download = (values = chosen) => queue.download(place, values)
  const copyKey = (x: ObjectItem) => {
    void copyText(objectPath(profile, place.bucket, x.key)).then(() => notify('对象路径已复制'), e => notify(message(e), 'error'))
  }
  const copiedOrShared = (x: ObjectItem) => {
    if (x.folder || local) copyKey(x)
    else show('share', [x])
  }
  const changeSort = (field: Sort) => {
    setDesc(sort === field ? !desc : field === 'modified' || field === 'size')
    setSort(field)
  }
  const reload = () => { setCursors([]); refresh() }
  useEffect(() => {
    clear()
    if (scroll.current) scroll.current.scrollTop = 0
  }, [version, cursor, search, recursive, foldersFirst, settings.page])
  useEffect(() => { if (check.current) check.current.indeterminate = !!chosen.length && !all }, [all, chosen.length, grid])
  useEffect(() => {
    if (!active) return
    function keyboard(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      const tag = target?.tagName
      if (document.querySelector('dialog[open],.popup,.picker-menu') ||
          target?.matches('input:not([type=checkbox]),textarea,select,[contenteditable=true]')) return
      const cmd = e.ctrlKey || e.metaKey
      const macCommand = mac && e.metaKey
      if (e.key === '/' && !cmd) input.current?.focus()
      else if (cmd && e.key.toLowerCase() === 'l') setEditing(true)
      else if (cmd && e.key.toLowerCase() === 'a') setSelected(items.map(x => x.key))
      else if (cmd && e.key.toLowerCase() === 'c' && chosen.length === 1 && !window.getSelection()?.toString()) copyKey(chosen[0])
      else if (e.key === 'Escape') clear()
      else if ((e.key === 'Backspace' && !cmd) || (e.key === 'ArrowUp' && (e.altKey || macCommand))) parent()
      else if (macCommand && e.key === 'ArrowDown' && chosen.length === 1) open(chosen[0])
      else if (e.key === 'Enter' && chosen.length === 1 && tag !== 'BUTTON' && !cmd) {
        if (mac && !readOnly) show('rename')
        else open(chosen[0])
      }
      else if (!readOnly && e.key === 'F2' && chosen.length === 1) show('rename')
      else if (!readOnly && (e.key === 'Delete' || (macCommand && e.key === 'Backspace')) && chosen.length) show('remove')
      else if (e.key === 'F5' || (cmd && e.key.toLowerCase() === 'r')) reload()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  function pick(x: ObjectItem, i: number, e: MouseEvent, multi = false) {
    if (e.shiftKey && anchor.current != null) {
      const keys = items.slice(Math.min(anchor.current, i), Math.max(anchor.current, i) + 1).map(x => x.key)
      setSelected(e.ctrlKey || e.metaKey ? [...new Set([...selected, ...keys])] : keys)
    } else {
      const exists = selected.includes(x.key)
      setSelected(multi || e.ctrlKey || e.metaKey ? exists ? selected.filter(k => k !== x.key) : [...selected, x.key] :
        exists && selected.length === 1 ? [] : [x.key])
      anchor.current = i
    }
  }
  function menu(values: ObjectItem[], full: boolean): MenuItem[] {
    const single = values.length === 1
    const x = values[0]
    const list: MenuItem[] = []
    if (single && full) list.push({ label: x.folder ? '打开文件夹' : '预览', icon: x.folder ? FolderOpen : Eye, action: () => open(x) })
    if (full) list.push({ label: '下载', icon: ArrowDownToLine, action: () => download(values) })
    if (single && !x.folder && !local) list.push(
      { label: '获取签名地址', icon: Link2, action: () => show('share', values) },
      { label: '获取访问地址', icon: Globe, action: () => show('address', values) },
      { label: '对象 ACL', icon: ShieldCheck, action: () => show('acl', values) }
    )
    if (single && !x.folder) list.push({ label: 'HTTP 头与元数据', icon: TableProperties, action: () => show('headers', values) })
    if (single && !x.folder && !readOnly) list.push({ label: '修改内容类型', icon: FileType, action: () => show('contentType', values) })
    if (single) list.push({ label: '复制对象路径', icon: ClipboardCopy, action: () => copyKey(x) })
    if (single && x.folder) {
      const f = { ...place, prefix: x.key }
      list.push({ label: favorites.some(z => samePlace(z, f)) ? '取消收藏' : '收藏文件夹', icon: Star, action: () => favorite(f) })
    }
    if (single && !readOnly) list.push({ label: '重命名', icon: PencilLine, divider: true, action: () => show('rename', values) })
    list.push({ label: '复制到', icon: Copy, action: () => show('copy', values) })
    if (!readOnly) list.push({ label: '移动到', icon: FolderInput, action: () => show('move', values) })
    if (single) list.push({ label: x.folder ? '文件夹详情' : '对象详情', icon: Info, action: () => show('info', values) })
    if (full && !readOnly) list.push({ label: '删除', icon: Trash2, danger: true, divider: true, action: () => show('remove', values) })
    return list
  }
  const handleDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDrag(0)
    if (files || action || !e.currentTarget.contains(e.target as Node)) return
    if (readOnly) { notify('只读连接无法上传文件', 'info'); return }
    try {
      const next = await droppedFiles(e.dataTransfer)
      if (next.length) setFiles(next)
      else notify('没有可上传的文件，空目录请使用新建文件夹。', 'info')
    } catch (e) { notify(message(e), 'error') }
  }
  function changed(text: string, partial = false) {
    if (action && ['remove', 'move', 'rename'].includes(action.kind) && !partial) {
      removeFavorites(f => f.profileId === profile.id && f.bucket === bucket.name && action.items.some(x => x.folder && f.prefix.startsWith(x.key)))
    }
    setAction(undefined)
    notify(text)
    reload()
  }
  const sortHead = (field: Sort, name: string) => {
    const Icon = sort !== field ? ArrowUpDown : desc ? ArrowDown : ArrowUp
    return <button className={'col-sort ' + (sort === field ? 'current' : '')} onClick={() => changeSort(field)}>{name}<Icon size={13}/></button>
  }
  const chooseAll = <input aria-label="全选本页" type="checkbox" disabled={!items.length} checked={all} ref={check} onChange={toggleAll}/>
  return <main className="file-pane" onDragOver={e => e.preventDefault()} onDrop={handleDrop}
    onDragEnter={e => {
      if (!readOnly && !files && !action && e.currentTarget.contains(e.target as Node) && e.dataTransfer.types.includes('Files')) setDrag(n => n + 1)
    }}
    onDragLeave={() => setDrag(n => Math.max(0, n - 1))}>
    <div className="file-heading">
      <div className="bucket-block"><BucketIcon size={21}/></div>
      <h1 className="ellipsis" title={bucket.name}>{bucket.name}</h1>
      <button className={'icon-btn star' + (saved ? ' saved' : '')} title={saved ? '取消收藏存储桶' : '收藏存储桶'}
        aria-label={saved ? '取消收藏存储桶' : '收藏存储桶'} onClick={() => favorite(root)}>
        <Star size={18} fill={saved ? 'currentColor' : 'none'}/>
      </button>
      <span className="region-tag"><MapPin size={13}/>{bucket.region}</span>
      {readOnly && <span className="tag blue">只读</span>}
      <div className="spacer"/>
      {!local && <>
        <Btn icon={Globe} tone="quiet" onClick={pane.manageDomains} title={bucket.access?.preferred || '设置访问与签名域名'}>
          自定义域名{!!bucket.access?.domains.length && <span className="domain-count">{bucket.access.domains.length}</span>}
        </Btn>
        <Btn icon={ShieldCheck} tone="quiet" onClick={pane.bucketAcl}>桶 ACL</Btn>
      </>}
      <Btn icon={Info} tone="quiet" onClick={() => bucketInfo(bucket)}>桶详情</Btn>
      <Menu items={bucketMenu(bucket)}>{openMenu => <IconButton label="存储桶操作" icon={Ellipsis} onClick={openMenu}/>}</Menu>
    </div>
    <div className="toolbar">
      <div className="row primary-actions">
        {!readOnly && <><div className="split-button">
          <Btn tone="primary" icon={ArrowUpFromLine} onClick={() => setFiles([])}>上传</Btn>
          <Menu left items={[
            { label: '上传文件', icon: ArrowUpFromLine, action: () => setFiles([]) },
            { label: '上传文件夹', icon: Folders, action: () => folder.current?.click() }
          ]}>{show => <button title="上传选项" aria-label="上传选项" onClick={show}><ChevronDown size={14}/></button>}</Menu>
          <input hidden type="file" multiple ref={folder} {...directoryAttrs} onChange={e => {
            if (e.target.files?.length) setFiles(pickedFiles(e.target.files))
            e.target.value = ''
          }}/>
        </div>
        <Btn icon={FolderPlus} onClick={() => show('mkdir', [])}>新建文件夹</Btn>
        <span className="divider"/></>}
        <Btn tone={readOnly ? 'primary' : ''} className="selection-action" icon={ArrowDownToLine} title="下载" disabled={!chosen.length} onClick={() => download()}><span>下载</span></Btn>
        {readOnly
          ? <Btn className="selection-action" icon={Copy} title="复制到" disabled={!chosen.length} onClick={() => show('copy')}><span>复制到</span></Btn>
          : <Btn className="selection-action" icon={Trash2} title="删除" disabled={!chosen.length} onClick={() => show('remove')}><span>删除</span></Btn>}
        <Menu left items={menu(chosen, false)}>{show => <Btn className="more-btn" disabled={!chosen.length} title="更多操作" onClick={show}>
          <span>更多</span><ChevronDown size={14}/>
        </Btn>}</Menu>
      </div>
      <div className="spacer"/>
      <div className="row file-tools">
        <div className={'input-icon search-files' + (recursive || !foldersFirst ? ' filtered' : '')}>
          <Search size={16}/><input ref={input} value={query} aria-label="按前缀搜索文件"
            placeholder={recursive ? '递归搜索文件名' : '搜索文件前缀'} onChange={e => setQuery(e.target.value)}
            title={recursive ? '匹配子目录中的文件名前缀。含 / 时按相对路径前缀搜索。' : '按当前目录中的名称前缀搜索'}
            onKeyDown={e => {
              if (e.key === 'Escape') { setQuery(''); input.current?.blur() }
              if (e.key === 'Enter') { setSearch(query); setCursors([]) }
            }}/>
          {query && <IconButton label="清空文件搜索" size={14} icon={X} onClick={() => setQuery('')}/>}
          <Menu items={[{ label: '当前目录', icon: FolderOpen, checked: !recursive, action: () => { setRecursive(false); setCursors([]) } },
            { label: '递归列出子目录', icon: Folders, checked: recursive, action: () => { setRecursive(true); setCursors([]) } },
            { label: '跨页目录优先', icon: List, divider: true, checked: foldersFirst, action: changeGrouping }]}>
            {show => <IconButton icon={ListFilter} size={16} label="搜索范围" onClick={show}/>}
          </Menu>
        </div>
        <IconButton className={'refresh-btn' + (listing.loading ? ' working' : '')} label="刷新" icon={RefreshCw} onClick={reload}/>
        <div className="segmented">
          <IconButton icon={List} label="列表视图" aria-pressed={!grid} onClick={() => update({ view: 'list' })}/>
          <IconButton icon={Grid2x2} label="网格视图" aria-pressed={grid} onClick={() => update({ view: 'grid' })}/>
        </div>
      </div>
    </div>
    <PathBar pane={pane} editing={editing} setEditing={setEditing} parent={parent}/>
    <div className={'file-table' + (grid ? ' grid' : '')}>
      <div className="file-head file-columns">
        <span className="box-cell">{chooseAll}</span>
        {!grid ? <>
          {sortHead('key', '文件名称')}
          <div className="col-size">{sortHead('size', '大小')}</div>
          <div className="col-storage">{sortHead('storageClass', '存储类型')}</div>
          <div className="col-time">{sortHead('modified', '最后修改时间')}</div>
          <span className="col-ops">操作</span>
        </> : <>
          <button onClick={toggleAll}>全选本页</button><span className="spacer"/>
          {sortHead('key', '名称')}{sortHead('size', '大小')}{sortHead('modified', '修改时间')}
        </>}
      </div>
      <div className="file-body scroll" ref={scroll} onClick={e => { if (e.target === e.currentTarget) clear() }}>
        {listing.loading ? recursive && search && !search.includes('/') ?
          <Empty title="正在搜索子目录…" icon={FileSearch} description="正在逐页查找文件名前缀，大目录可能需要较长时间。">
            <Btn onClick={() => { setQuery(''); setSearch(''); setRecursive(false); setCursors([]) }}>停止搜索</Btn>
            {slow && foldersFirst && <Btn onClick={changeGrouping}>仅本页目录优先</Btn>}
          </Empty> : slow && foldersFirst ?
          <Empty title="正在查找后续页的文件夹…" description="跨页目录优先可能需要列举整个目录。大目录可切换为仅本页目录优先。">
            <Btn onClick={changeGrouping}>仅本页目录优先</Btn>
          </Empty> : <Spinner label="正在加载文件…"/> :
          listing.error ? <Empty title="文件列表加载失败" description={listing.error} icon={CircleAlert}><Btn onClick={refresh}>重试本页</Btn></Empty> :
          !items.length ? search ? <Empty title={next ? '本页没有匹配的文件' : '没有找到匹配的文件'} icon={FileSearch}
            description={next ? '请继续查看下一页。' : '搜索从名称开头匹配，请检查前缀和大小写。'}>
            <Btn onClick={() => setQuery('')}>清空搜索</Btn></Empty> :
            <Empty title={listing.data?.next ? '本页没有可见文件' : '此目录为空'} description={readOnly ? '此连接已开启只读模式' : '将文件或文件夹拖到此处上传'}>
              {!readOnly && <Btn tone="flat" icon={ArrowUpFromLine} onClick={() => setFiles([])}>选择文件</Btn>}
            </Empty> :
          items.map((x, i) => {
            const picked = selectedKeys.has(x.key)
            const name = nameFrom(x, prefix)
            const link = !x.folder && !local
            const actions = menu([x], true)
            return <div key={x.key} className={'file-row file-columns' + (picked ? ' selected' : '')}
              data-object={x.key} onClick={e => pick(x, i, e)}
              onDoubleClick={e => { if (!(e.target as HTMLElement).closest('input,button,.box-cell,.row-actions')) open(x) }}
              onContextMenu={e => {
                e.preventDefault()
                if (!picked) setSelected([x.key])
                setContextMenu({ x: e.clientX, y: e.clientY, items: picked && chosen.length > 1 ? menu(chosen, true) : actions })
              }}>
              <span className="box-cell" onClick={e => { e.stopPropagation(); pick(x, i, e, true) }}>
                <input type="checkbox" checked={picked} readOnly aria-label={'选择 ' + name}/>
              </span>
              <button className="file-link" title={name} onClick={e => {
                e.stopPropagation()
                if (e.shiftKey || e.ctrlKey || e.metaKey) pick(x, i, e)
                else open(x)
              }}>
                <ItemIcon item={x} size={grid ? 61 : settings.compact ? 23 : 28}/>
                <span className="ellipsis">{name}</span>
              </button>
              <span className="col-size">{x.folder ? grid ? '文件夹' : '—' : formatSize(x.size)}</span>
              <span className="col-storage ellipsis" title={x.storageClass}>{storageName(x)}</span>
              <span className="col-time">{formatTime(x.modified)}</span>
              <div className="row-actions" onClick={e => e.stopPropagation()}>
                <IconButton icon={ArrowDownToLine} label={'下载 ' + leaf(x.key)} onClick={() => download([x])} size={16}/>
                <IconButton icon={link ? Link2 : ClipboardCopy} label={(link ? '获取临时链接 ' : '复制路径 ') + leaf(x.key)}
                  onClick={() => copiedOrShared(x)} size={16}/>
                <Menu items={actions}>{show => <IconButton icon={Ellipsis} label={leaf(x.key) + ' 更多操作'} onClick={show}/>}</Menu>
              </div>
            </div>
          })}
      </div>
    </div>
    <div className="file-footer">
      {chosen.length ? <><b>已选择 {chosen.length} 项</b><Btn tone="link" onClick={clear}>取消选择</Btn></> :
        <><span>本页 {dirs} 个文件夹，{items.length - dirs} 个文件</span><span className="middle-dot">·</span><span>{formatSize(bytes)}</span></>}
      <span className="spacer"/>
      {!foldersFirst && <Btn tone="link" onClick={changeGrouping}>恢复跨页目录优先</Btn>}
      {repeated && <span role="alert" className="danger-text">分页标记重复，请刷新</span>}
      <select aria-label="每页显示数量" value={settings.page} onChange={e => { setCursors([]); update({ page: Number(e.target.value) }) }}>
        {[20, 50, 100, 200, 500, 1000].map(n => <option key={n} value={n}>{n} 条 / 页</option>)}
      </select>
      <div className="pagination">
        <button type="button" className="icon-btn" aria-label="上一页" disabled={!cursor || listing.loading}
          onClick={() => setCursors(c => c.slice(0, -1))}><ChevronLeft size={16}/><span>上一页</span></button>
        <span aria-current="page">{cursors.length + 1}</span>
        <button type="button" className="icon-btn" aria-label="下一页" disabled={!next || repeated || listing.loading}
          onClick={() => next && setCursors(c => [...c, next])}><span>下一页</span><ChevronRight size={16}/></button>
      </div>
    </div>
    {action && <ObjectDialog {...action} {...{ place, profiles, profile, bucket, notify, changed, download }}
      updated={({ key, size, modified, etag, storageClass }) => listing.updateData(page => ({
        ...page, objects: page.objects.map(x => x.key === key ? { ...x, size, modified, etag, storageClass } : x)
      }))}
      manageDomains={pane.manageDomains} close={() => setAction(undefined)}/>}
    {files && <UploadDialog initial={files} place={place} profile={profile} close={() => setFiles(undefined)}
      submit={(list, overwrite) => { queue.addUploads(place, list, overwrite); setFiles(undefined) }}/>}
    {contextMenu && <Popup {...contextMenu} close={() => setContextMenu(undefined)}/>}
    {drag > 0 && <div className="drop-overlay"><UploadCloud size={47}/><strong>松开鼠标，上传到当前目录</strong>
      <span>{place.bucket}/{prefix}</span></div>}
  </main>
}
