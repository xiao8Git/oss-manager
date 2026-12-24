import { useEffect, useState } from 'react'
import { Check, Copy, FileText, RefreshCw, Search, Tags, X } from 'lucide-react'
import type { Details } from '../../shared/model'
import { copyText, message } from '../api'
import { Btn, IconButton, Notice } from './ui'

interface Field {
  name: string
  value: string
  prefix: string
}

export function ObjectHeaders({ file, local, refresh }: { file?: Details; local: boolean; refresh: () => void }) {
  const [query, setQuery] = useState('')
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(''), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  // Keep the filter while a fresh HEAD is in flight, without showing stale data.
  if (!file) return null
  const filter = query.trim().toLowerCase()
  const rows = (data: Record<string, string> = {}, prefix = ''): Field[] =>
    Object.entries(data).map(([name, value]) => ({ name, value, prefix }))
      .filter(row => (row.prefix + row.name).toLowerCase().includes(filter) || row.value.toLowerCase().includes(filter))
  const groups = [
    { title: '自定义元数据', icon: Tags, rows: rows(file.metadata, file.metadataPrefix), empty: '没有自定义元数据' },
    { title: local ? '本地对象属性' : 'HTTP 响应头', icon: FileText, rows: rows(file.headers), empty: '服务端未返回可显示的对象头' }
  ]
  const visible = groups.flatMap(group => group.rows)
  async function copy(id: string, value: string) {
    try {
      await copyText(value)
      setError('')
      setCopied(id)
    } catch (e) { setError(message(e)) }
  }
  function search(value: string) {
    setQuery(value)
    setCopied('')
  }
  return <div className="object-headers">
    <div className="row header-tools">
      <div className="input-icon">
        <Search size={16}/>
        <input aria-label="筛选头信息和元数据" placeholder="按名称或值筛选" value={query} onChange={e => search(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); search('') } }}/>
        {query && <IconButton label="清空筛选" icon={X} size={14} onClick={() => search('')}/>}
      </div>
      <IconButton label="刷新对象信息" icon={RefreshCw} onClick={() => { setCopied(''); setError(''); refresh() }}/>
      <Btn icon={copied === 'all' ? Check : Copy} disabled={!visible.length}
        onClick={() => copy('all', visible.map(row => row.prefix + row.name + ': ' + row.value).join('\n'))}>
        {copied === 'all' ? '已复制' : filter ? '复制结果' : '复制全部'}
      </Btn>
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="header-list scroll" key={filter}>
      {!visible.length && filter && <div className="header-empty" role="status">没有匹配的名称或值</div>}
      {groups.map(({ title, icon: Icon, rows, empty }) => filter && !rows.length ? null :
        <section key={title} aria-label={title}>
          <h3><Icon size={15}/>{title}<span>{rows.length}</span></h3>
          {!rows.length ? <div className="header-empty">{empty}</div> :
            <table aria-label={title}>
              <tbody>{rows.map(({ name, prefix, value }) => {
                const id = prefix + name
                const done = copied === title + id
                return <tr key={name}>
                  <th scope="row"><span>{prefix}</span>{name}</th>
                  <td>{value === '' ? <em>空值</em> : value}</td>
                  <td><IconButton size={15} icon={done ? Check : Copy} className={done ? 'copied' : ''}
                    label={(done ? '已复制 ' : '复制 ') + id + ' 的值'} onClick={() => copy(title + id, value)}/></td>
                </tr>
              })}</tbody>
            </table>}
        </section>)}
    </div>
  </div>
}
