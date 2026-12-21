import { leaf, type Listing, type ObjectItem, type Page } from '../shared/model'
import { UserError, type Store } from './store'

// The first matching key on the next page can be in the middle of a service
// response. Keep the source cursor and re-find that key instead of advancing
// past the entire batch (or treating a key as a V2 continuation token).
function resume(value?: string): { cursor?: string; key?: string } {
  if (!value) return {}
  try {
    const data = JSON.parse(value)
    if (Array.isArray(data) && data.length === 2 && (data[0] === null || typeof data[0] === 'string') && typeof data[1] === 'string')
      return { cursor: data[0] ?? undefined, key: data[1] }
  } catch { /* Invalid client cursor. */ }
  throw new UserError('搜索分页标记无效，请刷新后重试。')
}

export async function searchByName(store: Store, input: Listing, limit: number, signal?: AbortSignal): Promise<Page> {
  const { bucket, prefix, search = '' } = input
  const objects: ObjectItem[] = []
  const keys = new Set<string>()
  const visited = new Set<string>()
  let { cursor, key } = resume(input.cursor)
  do {
    signal?.throwIfAborted()
    if (cursor) {
      if (visited.has(cursor)) throw new UserError('搜索遇到重复分页标记，请刷新后重试。')
      visited.add(cursor)
    }
    const batch = await store.list(bucket, { prefix, cursor, recursive: true, limit: 1000, signal })
    signal?.throwIfAborted()
    const start = key ? batch.objects.findIndex(item => item.key === key) : 0
    if (start < 0) throw new UserError('搜索结果在翻页时发生了变化，请刷新后重试。')
    key = undefined
    for (const item of batch.objects.slice(start)) {
      if (!item.key.startsWith(prefix) || item.key === prefix || keys.has(item.key)) continue
      const relative = item.key.slice(prefix.length)
      if (!relative.startsWith(search) && !leaf(relative).startsWith(search)) continue
      if (objects.length === limit) return { objects, next: JSON.stringify([cursor ?? null, item.key]) }
      objects.push(item)
      keys.add(item.key)
    }
    cursor = batch.next
  } while (cursor)
  return { objects }
}
