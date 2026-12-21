import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Copy, House, Star } from 'lucide-react'
import { copyText, message } from '../api'
import { pathShortcut } from '../platform'
import { objectPath, samePlace } from '../state'
import type { PaneProps } from './Browser'
import { IconButton } from './ui'

export function PathBar({ pane, editing, setEditing, parent }: {
  pane: PaneProps; editing: boolean; setEditing: (v: boolean) => void; parent: () => void
}) {
  const { place, profile, go, notify, back, forward } = pane
  const path = objectPath(profile, place.bucket, place.prefix)
  const [value, setValue] = useState(path)
  const ref = useRef<HTMLInputElement>(null)
  const crumb = useRef<HTMLDivElement>(null)
  const tail = place.prefix.slice(profile.prefix.length)
  const segments = tail.split('/').filter(Boolean)
  useEffect(() => {
    if (editing) { ref.current?.focus(); ref.current?.select() }
    else if (crumb.current) crumb.current.scrollLeft = crumb.current.scrollWidth
  }, [editing])
  function submit() {
    const url = value.trim()
    const target = url.replace(/^[\w-]+:\/\//, '').replace(/^\/+|\/+$/g, '')
    const [bucket, ...parts] = target.split('/')
    const prefix = parts.length ? parts.join('/') + '/' : ''
    if (!pane.buckets.some(b => b.name === bucket)) return notify('找不到该存储桶，请检查名称。', 'error')
    if (!prefix.startsWith(profile.prefix) || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\'))) {
      return notify('目录无效或超出当前连接范围。', 'error')
    }
    setEditing(false)
    go({ profileId: profile.id, bucket, prefix })
  }
  const isStarred = pane.favorites.some(f => samePlace(f, place))
  return <div className="path-bar">
    <div className="navigate">
      <IconButton label="后退" icon={ArrowLeft} disabled={!back} onClick={back}/>
      <IconButton label="前进" icon={ArrowRight} disabled={!forward} onClick={forward}/>
      <IconButton label="上级目录" icon={ArrowUp} onClick={parent}/>
    </div>
    <span className="divider"/>
    {editing ? <input className="path-edit" aria-label="编辑路径" ref={ref} value={value}
      onBlur={() => { setEditing(false); setValue(path) }} onChange={e => setValue(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') ref.current?.blur() }}/> :
    <div className="breadcrumbs scroll" ref={crumb} onClick={() => { setValue(path); setEditing(true) }} title={`点击空白处编辑路径（${pathShortcut}）`}>
      <button className={!segments.length ? 'last' : ''} onClick={e => { e.stopPropagation(); go({ ...place, prefix: profile.prefix }) }}>
        <House size={15}/>{profile.prefix || '全部文件'}
      </button>
      {segments.map((segment, i) => <span key={i}><ChevronRight size={14}/>
        <button className={i === segments.length - 1 ? 'last' : ''} onClick={e => {
          e.stopPropagation()
          go({ ...place, prefix: profile.prefix + segments.slice(0, i + 1).join('/') + '/' })
        }}>{segment}</button>
      </span>)}
    </div>}
    <div className="path-tools">
      <IconButton label="复制当前路径" icon={Copy} size={15} onClick={() => copyText(path).then(() => notify('路径已复制'), e => notify(message(e), 'error'))}/>
      {!!tail && <button title={isStarred ? '取消收藏目录' : '收藏当前目录'} className={'icon-btn star' + (isStarred ? ' saved' : '')}
        onClick={() => pane.favorite(place)}><Star size={16} fill={isStarred ? 'currentColor' : 'none'}/></button>}
    </div>
  </div>
}
