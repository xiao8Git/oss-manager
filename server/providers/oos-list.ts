import type { ObjectItem, Page } from '../../shared/model'
import { UserError, type Query } from '../store'

export interface ListBatch {
  objects: ObjectItem[]
  truncated?: boolean
  marker?: string
  maxKeys?: number
}
type ReadBatch = (limit: number, cursor?: string, startAfter?: string) => Promise<ListBatch>

// A V2 continuation token is opaque. A missing token can be recovered with
// StartAfter, never by sending a key as ContinuationToken. NUL cannot occur in
// a token returned in XML 1.0. V1 cursors remain plain markers.
const afterKey = '\u0000'
const batchSize = 500
const maxBatches = 32

// Contents and CommonPrefixes are returned as separate arrays. Neither array's
// tail alone defines the page boundary. S3 orders keys by UTF-8 bytes.
function compareKeys(a: ObjectItem, b: ObjectItem) {
  return Buffer.compare(Buffer.from(a.key), Buffer.from(b.key))
}

export async function listOos(q: Query, v1: boolean, read: ReadBatch): Promise<Page> {
  const objects: ObjectItem[] = []
  const keys = new Set<string>()
  const visited = new Set<string>()
  const after = (key: string) => v1 ? key : afterKey + key
  let cursor = q.cursor
  for (let i = 0; i < maxBatches; i++) {
    q.signal?.throwIfAborted()
    if (cursor) visited.add(cursor)
    const remaining = q.limit - objects.length
    // If the last response filled the page but didn't reliably signal EOF,
    // look ahead without consuming the first object of the following page.
    // An inclusive V1 gateway may return the marker itself. Request room
    // for the next distinct key even when only one visible slot remains.
    const limit = remaining ? Math.min(batchSize, Math.max(remaining, v1 && cursor ? 2 : 1)) : 2
    const startAfter = !v1 && cursor?.startsWith(afterKey) ? cursor.slice(1) : undefined
    const batch = await read(limit, startAfter ? undefined : cursor, startAfter)
    const rows = batch.objects
    const fresh = rows.filter(item => {
      if (!item.key.startsWith(q.prefix)) throw new UserError('天翼云返回的对象超出请求的目录或前缀，请检查列表版本。')
      if (item.key === q.excludeKey || item.key === (v1 ? cursor : startAfter) || keys.has(item.key)) return false
      keys.add(item.key)
      return true
    })
    if (!remaining && fresh.length) return { objects, next: cursor }
    // Some gateways apply MaxKeys to files and return prefixes in addition.
    // Resume after the last entry actually shown, not the last entry fetched.
    if (fresh.length > remaining) {
      const visible = fresh.sort(compareKeys).slice(0, remaining)
      return { objects: objects.concat(visible), next: after(visible.at(-1)!.key) }
    }
    objects.push(...fresh)
    const full = rows.length >= Math.min(limit, batch.maxKeys || limit)
    const uncertain = q.limit > 1 && rows.length > 0 && (full || batch.truncated == null)
    if (!batch.truncated && !batch.marker && rows.length === 1 && rows[0].key === (v1 ? cursor : startAfter)) return { objects }
    if (!rows.length && !batch.truncated && batch.marker === cursor) return { objects }
    if (!batch.truncated && !batch.marker && !uncertain) return { objects }

    let next = batch.marker
    if (!next && rows.length) {
      const last = rows.reduce((a, b) => compareKeys(a, b) > 0 ? a : b)
      next = after(last.key)
    }
    if (!next) throw new UserError('天翼云未返回下一页标记或对象键，请刷新后重试。')
    if (visited.has(next)) throw new UserError('天翼云返回了重复的分页标记，已停止翻页。请检查列表版本。')
    if (objects.length === q.limit && batch.truncated && fresh.length) return { objects, next }
    cursor = next
  }
  // Bound requests even if a gateway supplies endless empty pages or very
  // small batches. Preserve the continuation for subsequent user navigation.
  if (!objects.length) throw new UserError('天翼云连续返回空页，请检查列表版本或稍后重试。')
  return { objects, next: cursor }
}
