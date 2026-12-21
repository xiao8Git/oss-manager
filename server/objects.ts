import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { lookup } from 'mime-types'
import {
  type ItemRef, type ObjectItem, type LocationRef, type Listing, type Mutation, type Page,
  type Picked, type Relocation, type Args, pageSize
} from '../shared/model'
import { describeError, isMissing, MB, mimeType, type Store, UserError } from './store'
import type { Profiles } from './profiles'
import type { Batch } from './transfers'
import { validateBucketName, validateKey } from './validation'
import { preview } from './preview'
import { objectAddress } from '../shared/domains'
import { searchByName } from './search'

const maxObjects = 10000
const sum = (items: ObjectItem[]) => items.reduce((v, o) => v + o.size, 0)
function revision(items: ObjectItem[]) {
  return createHash('sha256').update(JSON.stringify(items.map(x => [x.key, x.etag, x.size, x.modified]))).digest('hex')
}
async function exists(store: Store, bucket: string, key: string) {
  if (key.endsWith('/')) return !!(await store.list(bucket, { prefix: key, limit: 1, recursive: true })).objects.length
  try {
    await store.head(bucket, key)
    return true
  } catch (e) {
    if (isMissing(e)) return false
    throw e
  }
}
function checkRevision(current: ObjectItem, expected: ObjectItem, name = '源对象') {
  if (current.size !== expected.size || (expected.etag && current.etag !== expected.etag)) {
    throw new UserError(name + '已改变，请刷新列表后重试。')
  }
}

export class Objects {
  private writes = new Set<string>()
  constructor(private profiles: Profiles) {}

  private bucketAccess(ref: LocationRef) {
    if (this.profiles.session(ref.profileId).profile.bucket) throw new UserError('指定桶连接不能创建或删除存储桶。')
    return this.profiles.writable(ref)
  }
  async createBucket(ref: LocationRef) {
    const { profile } = this.profiles.session(ref.profileId)
    validateBucketName(ref.bucket, profile.provider === 'tencent')
    const store = this.bucketAccess(ref)
    if ((await store.buckets()).some(b => b.name === ref.bucket)) throw new UserError('同名存储桶已存在。')
    await store.createBucket(ref.bucket)
    return { name: ref.bucket, region: profile.region, created: new Date().toISOString() }
  }
  async deleteBucket(ref: LocationRef) {
    const store = this.bucketAccess(ref)
    const page = await store.list(ref.bucket, { prefix: '', limit: 1, recursive: true })
    if (page.objects.length || page.next) throw new UserError('存储桶中仍有对象，无法删除。请先清空存储桶。')
    await store.deleteBucket(ref.bucket)
  }
  async list(input: Listing, signal?: AbortSignal): Promise<Page> {
    const { bucket, prefix, recursive = false, cursor, limit = pageSize, search = '' } = input
    const store = this.profiles.access(input, prefix)
    if (search) validateKey(prefix + search)
    if (recursive && search && !search.includes('/')) return searchByName(store, input, limit, signal)
    const result = await store.list(bucket, { prefix: prefix + search, excludeKey: prefix, cursor, limit, recursive, signal })
    if (result.next && cursor === result.next) throw new UserError('服务端返回了重复的分页标记。')
    const seen = new Set<string>()
    const objects = result.objects.filter(o => {
      if (!o.key || !o.key.startsWith(prefix) || o.key === prefix || seen.has(o.key)) return false
      seen.add(o.key)
      return true
    })
    return { objects, next: result.next }
  }
  async writeLocked<T>(ref: ItemRef, overwrite: boolean, writer: (store: Store) => Promise<T>) {
    const store = this.profiles.writable(ref, ref.key)
    const lock = JSON.stringify([ref.profileId, ref.bucket, ref.key])
    if (this.writes.has(lock)) throw new UserError('正在写入同名对象，请稍后重试。')
    this.writes.add(lock)
    try {
      if (!overwrite && await exists(store, ref.bucket, ref.key)) throw new UserError('同名对象已存在，未覆盖。')
      return await writer(store)
    } finally {
      this.writes.delete(lock)
    }
  }
  async mkdir(ref: ItemRef) {
    if (!ref.key.endsWith('/') || ref.key.endsWith('//')) throw new UserError('请填写有效的文件夹名称。')
    await this.writeLocked(ref, false, store => store.put(ref.bucket, ref.key, Readable.from([]), {
      size: 0, contentType: 'application/x-directory'
    }))
  }
  head(ref: ItemRef) { return this.profiles.access(ref, ref.key).head(ref.bucket, ref.key) }
  async link(ref: Args<'address'>, seconds?: number) {
    const store = this.profiles.access(ref, ref.key)
    if (ref.key.endsWith('/')) throw new UserError('请选择单个文件获取链接。')
    const domain = this.profiles.domain(ref)
    if (domain && !seconds) return objectAddress(domain, ref.bucket, ref.key)
    // The SDK resolves service-specific hosts, ports and escaping locally.
    // Never substitute a different host in an already signed URL.
    const raw = await store.sign(ref.bucket, ref.key, seconds ?? 60, domain)
    const parsed = new URL(raw)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash ||
        (domain && (parsed.origin !== domain.origin ||
          decodeURIComponent(parsed.pathname) !== '/' + (domain.pathStyle ? ref.bucket + '/' : '') + ref.key))) {
      throw new UserError('生成的地址与所选域名或对象路径不一致，请检查域名和地址格式。')
    }
    return seconds ? raw : parsed.origin + parsed.pathname
  }
  preview(ref: ItemRef) { return preview(this.profiles.access(ref, ref.key), ref) }
  async write(ref: Args<'write'>) {
    if (ref.key.endsWith('/')) throw new UserError('无法编辑文件夹。')
    const data = Buffer.from(ref.text)
    if (data.length > MB) throw new UserError('文本内容不能超过 1 MB。')
    await this.writeLocked(ref, true, async store => {
      const details = await store.head(ref.bucket, ref.key)
      if (!ref.etag || details.etag !== ref.etag) throw new UserError('对象版本已变化或缺少 ETag，请重新预览文件。')
      await store.put(ref.bucket, ref.key, Readable.from(data), {
        size: data.length, contentType: mimeType(details.contentType || lookup(ref.key) || 'text/plain')
      })
    })
  }

  // Resolve an immutable work list before any write. Never delete while paging a changing prefix.
  async expand(ref: Picked, signal?: AbortSignal) {
    const { bucket, profileId } = ref
    const selected = [...new Set(ref.keys)]
    const result = new Map<string, ObjectItem>()
    const folders = selected.filter(k => k.endsWith('/'))
    const add = (x: ObjectItem) => {
      validateKey(x.key)
      this.profiles.access(ref, x.key)
      result.set(x.key, x)
      if (result.size > maxObjects) throw new UserError('单次操作最多处理 10,000 个对象，请按目录分批操作。')
    }
    for (const key of selected) {
      signal?.throwIfAborted()
      const store = this.profiles.access(ref, key)
      if (folders.some(p => key !== p && key.startsWith(p))) continue
      if (!key.endsWith('/')) {
        add(await store.head(bucket, key))
        continue
      }
      if (key === this.profiles.session(profileId).profile.prefix) throw new UserError('不能对整个授权根目录进行此操作。')
      let cursor: string | undefined
      const seen = new Set<string>()
      const size = result.size
      do {
        signal?.throwIfAborted()
        const page = await store.list(bucket, { prefix: key, cursor, limit: 1000, recursive: true, signal })
        for (const item of page.objects) {
          if (!item.key.startsWith(key)) throw new UserError('服务端返回的对象超出所选目录，已中止操作。')
          add(item)
        }
        cursor = page.next
        if (cursor) {
          if (seen.has(cursor)) throw new UserError('服务端分页标记重复，已中止操作。')
          seen.add(cursor)
        }
      } while (cursor)
      if (result.size === size) throw new UserError('所选目录已不存在，请刷新列表。')
    }
    return [...result.values()]
  }
  async plan(ref: Picked) {
    const items = await this.expand(ref)
    return { count: items.length, bytes: sum(items), revision: revision(items) }
  }
  async remove(ref: Args<'remove'>, { job, signal }: Batch): Promise<Mutation> {
    const store = this.profiles.writable(ref)
    const items = await this.expand(ref, signal)
    if (revision(items) !== ref.revision) throw new UserError('所选内容自确认后发生了变化，已取消删除。')
    const result: Mutation = { count: 0, bytes: 0, failed: [] }
    job.phase = 'remove'
    job.total = items.length
    for (const item of items.reverse()) {
      if (signal.aborted) return { ...result, stopped: true }
      job.key = item.key
      try {
        await store.remove(ref.bucket, item.key)
        result.count++
        result.bytes += item.size
      } catch (e) {
        result.failed.push({ key: item.key, message: describeError(e) })
      }
      job.loaded++
    }
    return result
  }

  async relocate(ref: Relocation, { job, signal }: Batch): Promise<Mutation> {
    const { dest, keys, bucket, fromPrefix, move, rename } = ref
    const same = dest.profileId === ref.profileId && dest.bucket === bucket
    if (keys.some(k => !k.startsWith(fromPrefix))) throw new UserError('源目录与所选对象不匹配。')
    if (rename && (keys.length !== 1 || rename.includes('/'))) throw new UserError('请输入单个名称，不要包含路径。')
    if (same && !rename && keys.some(k => k.endsWith('/') && dest.prefix.startsWith(k))) {
      throw new UserError('不能把文件夹复制或移动到其自身或子目录中。')
    }
    const source = move ? this.profiles.writable(ref, fromPrefix) : this.profiles.access(ref, fromPrefix)
    const target = this.profiles.writable(dest, dest.prefix)
    const work = (await this.expand(ref, signal)).map(item => {
      const suffix = rename
        ? rename + (keys[0].endsWith('/') ? '/' : '') + item.key.slice(keys[0].length)
        : item.key.slice(fromPrefix.length)
      const key = validateKey(dest.prefix + suffix)
      if (same && key === item.key) throw new UserError('目标与源路径相同，请选择其他目录或名称。')
      return { item, key }
    })
    const result: Mutation = { count: 0, bytes: 0, failed: [] }
    job.phase = 'copy'
    job.total = work.length
    const copied = new Map<string, ObjectItem>()
    for (const { item, key } of work) {
      if (signal.aborted) return { ...result, stopped: true }
      job.key = item.key
      try {
        await this.writeLocked({ ...dest, key }, false, async () => {
          signal.throwIfAborted()
          if (same && item.size < 1024 * MB) {
            await source.copy(bucket, item.key, key)
          } else {
            const info = await source.head(bucket, item.key)
            checkRevision(info, item)
            const stream = await source.read(bucket, item.key)
            try {
              await target.put(dest.bucket, key, stream, { size: item.size, contentType: mimeType(info.contentType), signal })
            } finally {
              stream.destroy()
            }
          }
          const copy = await target.head(dest.bucket, key)
          if (copy.size !== item.size) throw new UserError('复制后文件大小不匹配。')
          if (move) copied.set(key, copy)
        })
        result.count++
        result.bytes += item.size
      } catch (e) {
        if (signal.aborted) return { ...result, stopped: true }
        result.failed.push({ key: item.key, message: describeError(e) })
      }
      job.loaded++
    }
    // Copy failures must never cause a partially deleted source tree.
    if (move && !result.failed.length) {
      job.phase = 'cleanup'
      job.loaded = 0
      result.removed = 0
      for (const { item, key } of work.reverse()) {
        if (signal.aborted) return { ...result, stopped: true }
        job.key = item.key
        try {
          // The destination could have been removed or edited during a long move.
          checkRevision(await target.head(dest.bucket, key), copied.get(key)!, '目标对象')
          checkRevision(await source.head(bucket, item.key), item)
          if (signal.aborted) return { ...result, stopped: true }
          await source.remove(bucket, item.key)
          result.removed++
        } catch (e) {
          result.failed.push({ key: item.key, message: '已复制，未删除源对象。' + describeError(e) })
        }
        job.loaded++
      }
    }
    return result
  }
}
