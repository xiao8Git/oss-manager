import { useEffect, useRef, useState } from 'react'
import { leaf, type Place, type ObjectItem } from '../shared/model'
import { call, message, upload } from './api'
import { useLatest, type Toast } from './state'

export interface LocalFile { file: File; path: string }
export type Status = 'queued' | 'running' | 'cancelled' | 'done' | 'failed'
export interface Task {
  id: string
  name: string
  direction: 'upload' | 'download'
  place: Place
  size: number
  loaded: number
  speed: number
  status: Status
  created: number
  error?: string
  file?: File
  overwrite?: boolean
  keys: string[]
}

const id = () => crypto.randomUUID()
function triggerBrowserDownload(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function useTransfers(parallel: number, notify: Toast, changed: (place: Place) => void) {
  const [tasks, setTasks] = useState<Task[]>([])
  const current = useLatest(tasks)
  const refresh = useLatest(changed)
  const running = useRef(new Map<string, AbortController>())
  const pendingBrowser = useRef(new Set<string>())
  function update(taskId: string, next: Partial<Task>) {
    setTasks(all => all.map(t => t.id === taskId ? { ...t, ...next } : t))
  }

  function finish(task: Task, status: 'done' | 'failed' | 'cancelled', error?: string) {
    if (!running.current.delete(task.id)) return
    pendingBrowser.current.delete(task.id)
    update(task.id, { status, speed: 0, error, ...(status === 'done' && { file: undefined }) })
    if (status === 'failed') notify(task.name + '：' + error, 'error')
    if (status === 'done' && task.direction === 'upload') refresh.current(task.place)
  }
  async function start(t: Task) {
    const controller = new AbortController()
    running.current.set(t.id, controller)
    update(t.id, { status: 'running', loaded: 0 })
    try {
      if (t.direction === 'upload' && t.file) {
        await upload({
          ...t.place, key: t.keys[0], id: t.id, size: t.file.size, contentType: t.file.type, overwrite: t.overwrite
        }, t.file, controller.signal)
        finish(t, 'done')
      } else {
        const result = await call('download', { ...t.place, id: t.id, keys: t.keys }, controller.signal)
        if (result.url && !controller.signal.aborted) {
          pendingBrowser.current.add(t.id)
          triggerBrowserDownload(result.url)
        } else finish(t, result.cancelled ? 'cancelled' : 'done')
      }
    } catch (error) {
      finish(t, controller.signal.aborted ? 'cancelled' : 'failed', message(error))
    }
  }
  const active = tasks.filter(t => t.status === 'running' || t.status === 'queued').length
  useEffect(() => {
    const slots = parallel - running.current.size
    if (slots < 1) return
    for (const t of tasks.filter(t => t.status === 'queued' && !running.current.has(t.id)).slice(0, slots)) void start(t)
  }, [tasks, parallel])
  useEffect(() => {
    if (!active) return
    let busy = false
    let last = performance.now()
    const timer = setInterval(async () => {
      const ids = [...running.current.keys()]
      if (!ids.length || busy) return
      busy = true
      try {
        const jobs = await call('jobs', { ids })
        const elapsed = (performance.now() - last) / 1000
        last = performance.now()
        for (const job of jobs) {
          if (!running.current.has(job.id)) continue
          const t = current.current.find(t => t.id === job.id)
          if (!t) continue
          const instant = (job.loaded - t.loaded) / elapsed
          update(t.id, { loaded: job.loaded, size: job.total, speed: t.speed ? .7 * t.speed + .3 * instant : instant })
          if (pendingBrowser.current.has(t.id) && job.state !== 'running') finish(t, job.state, job.error)
        }
      } catch (e) {
        for (const t of current.current) if (pendingBrowser.current.has(t.id)) finish(t, 'failed', message(e))
      } finally { busy = false }
    }, 400)
    return () => clearInterval(timer)
  }, [!!active, current])

  function addUploads(place: Place, files: LocalFile[], overwrite: boolean) {
    const added = files.map(({ file, path }): Task => ({
      id: id(), name: path, direction: 'upload', place, keys: [place.prefix + path], created: Date.now(),
      size: file.size, loaded: 0, status: 'queued', speed: 0, file, overwrite
    }))
    setTasks(all => [...all, ...added])
    notify('已将 ' + files.length + ' 个文件加入上传队列')
  }
  function download(place: Place, items: ObjectItem[]) {
    if (!items.length) return
    const name = items.length > 1 ? place.bucket + '.zip' : leaf(items[0].key) + (items[0].folder ? '.zip' : '')
    setTasks(all => [...all, {
      id: id(), name, place, direction: 'download', keys: items.map(x => x.key), created: Date.now(),
      size: items.reduce((v, x) => v + x.size, 0), loaded: 0, status: 'queued', speed: 0
    }])
    notify('已加入下载队列：' + name)
  }
  function cancel(t: Task) {
    const controller = running.current.get(t.id)
    if (controller) {
      controller.abort()
      void call('cancel', { id: t.id }).catch(() => {})
      finish(t, 'cancelled')
    } else if (t.status === 'queued') update(t.id, { status: 'cancelled' })
  }
  function retry(t: Task) {
    update(t.id, { id: id(), created: Date.now(), loaded: 0, error: undefined, status: 'queued' })
  }
  function clear() { setTasks(tasks => tasks.filter(t => t.status === 'running' || t.status === 'queued')) }
  function dismiss(t: Task) { setTasks(items => items.filter(x => x.id !== t.id)) }
  return { tasks, active, addUploads, download, cancel, retry, clear, dismiss }
}
export type Queue = ReturnType<typeof useTransfers>

async function fromEntry(entry: FileSystemEntry): Promise<LocalFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
    return [{ file, path: entry.fullPath.replace(/^\//, '') }]
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const result: LocalFile[] = []
  for (;;) {
    const items = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!items.length) return result
    for (const child of items) result.push(...await fromEntry(child))
  }
}
export function pickedFiles(files: FileList) {
  return Array.from(files, file => ({ file, path: file.webkitRelativePath || file.name }))
}
export async function droppedFiles(data: DataTransfer) {
  const entries = Array.from(data.items, item => item.webkitGetAsEntry?.()).filter((item): item is FileSystemEntry => !!item)
  if (!entries.length) return pickedFiles(data.files)
  return (await Promise.all(entries.map(fromEntry))).flat()
}
