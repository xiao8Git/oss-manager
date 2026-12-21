import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { Readable, Transform, addAbortSignal } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { lookup } from 'mime-types'
import { ZipFile } from 'yazl'
import { leaf, type Download, type Job, type ObjectItem, type Upload, type Mutation } from '../shared/model'
import { describeError, mimeType, UserError, type Store } from './store'
import type { Profiles } from './profiles'
import type { Objects } from './objects'

export type ChooseDestination = (name: string) => Promise<string | undefined>
type Tracker = { job: Job; aborter: AbortController; owner: string; destination?: string }
export type Batch = { job: Job; signal: AbortSignal }
type Ticket = {
  name: string; contents: ObjectItem[]; store: Store; request: Download; single: boolean; tracker: Tracker
}

export function safeFileName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202A-\u202E\u2066-\u2069]/g, '_').replace(/[ .]+$/, '')
  if (!cleaned || /^((com|lpt)[1-9]|con|prn|aux|nul)(\.|$)/i.test(cleaned)) return '_' + cleaned
  return cleaned
}

function output(ticket: Ticket): Promise<Readable> {
  const { single, request, contents, store, tracker } = ticket
  const { job, aborter } = tracker
  const { signal } = aborter
  const open = async (item: ObjectItem) => {
    signal.throwIfAborted()
    const stream = addAbortSignal(signal, await store.read(request.bucket, item.key))
    let count = 0
    const meter = new Transform({
      transform(chunk: Buffer, _, done) {
        count += chunk.length
        job.loaded += chunk.length
        if (count > item.size) return done(new UserError('下载期间对象大小发生变化。'))
        done(null, chunk)
      },
      flush(done) { done(count === item.size ? null : new UserError('下载数据不完整，请重试。')) }
    })
    stream.on('error', e => meter.destroy(e))
    meter.on('close', () => stream.destroy())
    return stream.pipe(meter)
  }
  if (single) return open(contents[0])
  const zip = new ZipFile()
  const stream = zip.outputStream as Readable
  const names = new Set<string>()
  zip.on('error', e => stream.destroy(e))
  for (const item of contents) {
    const path = item.key.slice(request.prefix.length).replace(/\/$/, '').split('/').map(safeFileName).join('/')
    if (!path || names.has(path.toLowerCase())) {
      throw new UserError('部分对象在本地映射为同名文件，请分批下载。')
    }
    names.add(path.toLowerCase())
    const options = { mtime: item.modified ? new Date(item.modified) : new Date() }
    if (item.folder) {
      if (item.size !== 0) throw new UserError('该目录标记包含数据，无法无损打包。')
      zip.addEmptyDirectory(path + '/', options)
    } else {
      zip.addReadStreamLazy(path, { ...options, size: item.size, compress: false }, cb => {
        open(item).then(source => {
          source.on('error', e => stream.destroy(e))
          const stop = () => source.destroy()
          stream.once('close', stop)
          source.once('close', () => stream.off('close', stop))
          cb(null, source)
        }, e => stream.destroy(e))
      })
    }
  }
  zip.end()
  return Promise.resolve(stream)
}

export class Transfers {
  private tasks = new Map<string, Tracker>()
  private tickets = new Map<string, Ticket>()
  constructor(private profiles: Profiles, private objects: Objects, private choose?: ChooseDestination) {}

  private start(id: string, owner: string, total: number): Tracker {
    if (this.tasks.has(id)) throw new UserError('传输任务编号重复。')
    const t: Tracker = { job: { id, loaded: 0, total, state: 'running' }, owner, aborter: new AbortController() }
    this.tasks.set(id, t)
    return t
  }
  private finish(t: Tracker, error?: unknown) {
    if (t.job.state !== 'running') return
    if (error) {
      t.job.state = t.aborter.signal.aborted ? 'cancelled' : 'failed'
      t.job.error = t.job.state === 'cancelled' ? '已取消' : describeError(error)
      t.aborter.abort()
    } else {
      t.job.loaded = t.job.total
      t.job.state = 'done'
    }
    setTimeout(() => this.tasks.delete(t.job.id), 300000).unref()
  }
  status(ids: string[]) {
    return ids.flatMap(id => this.tasks.has(id) ? [this.tasks.get(id)!.job] : [])
  }
  busy(profileId?: string) {
    return [...this.tasks.values()].some(t => (!profileId || t.owner === profileId || t.destination === profileId) && t.job.state === 'running')
  }
  cancel(id: string) {
    const t = this.tasks.get(id)
    if (!t || t.job.state !== 'running') return
    t.aborter.abort()
    for (const [key, ticket] of this.tickets) {
      if (ticket.tracker === t) {
        this.tickets.delete(key)
        this.finish(t, new UserError('已取消'))
      }
    }
  }
  close() { for (const id of this.tasks.keys()) this.cancel(id) }

  async batch(ref: { taskId?: string; profileId: string; dest?: { profileId: string } }, run: (batch: Batch) => Promise<Mutation>) {
    const t = this.start(ref.taskId || randomUUID(), ref.profileId, 0)
    t.destination = ref.dest?.profileId
    t.job.phase = 'listing'
    try {
      const result = await run({ job: t.job, signal: t.aborter.signal })
      this.finish(t, result.stopped ? new UserError('已停止') : result.failed.length ? new UserError('部分操作失败') : undefined)
      return result
    } catch (e) {
      this.finish(t, e)
      if (t.job.state === 'cancelled') throw new UserError('已停止操作。')
      throw e
    }
  }

  async upload(input: Upload, body: Readable) {
    if (input.key.endsWith('/')) throw new UserError('上传路径必须包含文件名。')
    const t = this.start(input.id, input.profileId, input.size)
    const { signal } = t.aborter
    try {
      await this.objects.writeLocked(input, !!input.overwrite, async store => {
        signal.throwIfAborted()
        await store.put(input.bucket, input.key, addAbortSignal(signal, body), {
          size: input.size, contentType: mimeType(input.contentType || lookup(input.key) || 'application/octet-stream'),
          signal, onProgress: n => { t.job.loaded = n }
        })
      })
      this.finish(t)
    } catch (e) {
      this.finish(t, e)
      throw e
    }
  }

  async download(request: Download) {
    const { id, profileId, keys, prefix, bucket } = request
    const store = this.profiles.access(request, prefix)
    if (keys.some(key => !key.startsWith(prefix))) throw new UserError('下载路径超出当前目录。')
    const single = keys.length === 1 && !keys[0].endsWith('/')
    const name = safeFileName(single ? leaf(keys[0]) : (keys.length === 1 ? leaf(keys[0]) : bucket) + '.zip')
    const tracker = this.start(id, profileId, 0)
    const { signal } = tracker.aborter
    try {
      const contents = await this.objects.expand(request, signal)
      signal.throwIfAborted()
      tracker.job.total = contents.reduce((n, x) => n + x.size, 0)
      const ticket: Ticket = { store, request, contents, single, tracker, name }
      if (!this.choose) {
        const token = randomUUID()
        this.tickets.set(token, ticket)
        setTimeout(() => {
          if (this.tickets.delete(token)) this.finish(tracker, new UserError('浏览器未开始下载，请允许下载并重试。'))
        }, 60000).unref()
        return { url: '/download/' + token }
      }
      const path = await this.choose(name)
      if (!path) {
        this.cancel(id)
        this.finish(tracker, new UserError('已取消'))
        return { cancelled: true }
      }
      const part = join(dirname(path), '.clouddock-' + randomUUID() + '.part')
      try {
        signal.throwIfAborted()
        await pipeline(await output(ticket), createWriteStream(part, { flags: 'wx', mode: 0o600 }), { signal })
        signal.throwIfAborted()
        await rename(part, path)
      } finally {
        await rm(part, { force: true }).catch(() => {})
      }
      this.finish(tracker)
      return {}
    } catch (e) {
      this.finish(tracker, e)
      throw e
    }
  }
  async serve(token: string, response: ServerResponse) {
    const ticket = this.tickets.get(token)
    if (!ticket) {
      response.writeHead(404).end()
      return
    }
    this.tickets.delete(token)
    const { name, single, tracker } = ticket
    try {
      const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))
      const file = await output(ticket)
      response.setHeader('Content-Type', single ? 'application/octet-stream' : 'application/zip')
      response.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encoded)
      if (single) response.setHeader('Content-Length', tracker.job.total)
      await pipeline(file, response, { signal: tracker.aborter.signal })
      this.finish(tracker)
    } catch (e) {
      this.finish(tracker, e)
      response.destroy()
    }
  }
}
