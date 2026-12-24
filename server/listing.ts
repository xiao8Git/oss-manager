import { leaf, type Listing, type ObjectItem, type Page } from '../shared/model'
import { UserError, type Store } from './store'

type Group = 'folders' | 'files' | 'all'
type Position = { group: Group; cursor?: string; key?: string }
type Row = { item: ObjectItem; cursor?: string }

// Re-read the source batch and seek to the first unconsumed key. Service
// cursors, in particular opaque V2 continuation tokens, must survive verbatim.
function resume(value: string | undefined, grouped: boolean): Position {
  if (!value) return { group: grouped ? 'folders' : 'all' }
  try {
    const data = JSON.parse(value)
    if (Array.isArray(data) && data.length === 3) {
      const [group, cursor, key] = data
      if ((grouped ? group === 'folders' || group === 'files' : group === 'all') &&
          (cursor === null || typeof cursor === 'string') && typeof key === 'string' && key)
        return { group, cursor: cursor ?? undefined, key }
    }
  } catch { /* Invalid client cursor. */ }
  throw new UserError('列表分页标记无效，请刷新后重试。')
}

export async function listPage(store: Pick<Store, 'list'>, input: Listing, limit: number, signal?: AbortSignal): Promise<Page> {
  const { bucket, prefix, search = '', recursive = false, foldersFirst = true } = input
  const byName = recursive && !!search && !search.includes('/')
  const scope = byName ? prefix : prefix + search

  async function read(cursor: string | undefined, size: number) {
    signal?.throwIfAborted()
    const batch = await store.list(bucket, { prefix: scope, excludeKey: prefix, cursor, limit: size, recursive, signal })
    signal?.throwIfAborted()
    if (batch.next && cursor === batch.next) throw new UserError('服务端返回了重复的分页标记。')
    const seen = new Set<string>()
    const objects = batch.objects.filter(item => {
      if (!item.key || item.key === prefix || !item.key.startsWith(scope) || seen.has(item.key)) return false
      seen.add(item.key)
      if (!byName) return true
      const relative = item.key.slice(prefix.length)
      return relative.startsWith(search) || leaf(relative).startsWith(search)
    })
    return { objects, next: batch.next }
  }

  // The directory tree and quick browsing use the provider's own page size.
  if (!foldersFirst && !byName) return read(input.cursor, limit)

  const position = resume(input.cursor, foldersFirst)
  const objects: ObjectItem[] = []
  const keys = new Set<string>()
  function append({ item, cursor }: Row, group: Group) {
    if (keys.has(item.key)) return
    if (objects.length === limit) return JSON.stringify([group, cursor ?? null, item.key])
    objects.push(item)
    keys.add(item.key)
  }

  // While looking for late prefixes, retain at most one visible page of files
  // plus lookahead. Once in the file group no further prefix scan is needed.
  const files = new Map<string, Row>()
  async function scan({ group, cursor, key }: Position) {
    const visited = new Set<string>()
    do {
      if (cursor) {
        if (visited.has(cursor)) throw new UserError('服务端返回了重复的分页标记。')
        visited.add(cursor)
      }
      const batch = await read(cursor, 1000)
      if (group === 'folders' && !position.cursor) {
        for (const item of batch.objects) {
          if (files.size > limit) break
          if (!item.folder && !files.has(item.key)) files.set(item.key, { item, cursor })
        }
      }
      const start = key ? batch.objects.findIndex(o => o.key === key && (group === 'all' || o.folder === (group === 'folders'))) : 0
      if (start < 0) throw new UserError('列表在翻页时发生了变化，请刷新后重试。')
      key = undefined
      for (let i = start; i < batch.objects.length; i++) {
        const item = batch.objects[i]
        if (group !== 'all' && item.folder !== (group === 'folders')) continue
        const next = append({ item, cursor }, group)
        if (next) return next
      }
      cursor = batch.next
    } while (cursor)
  }

  const next = await scan(position)
  if (next || position.group !== 'folders') return { objects, next }
  // If this directory page started partway through the listing, earlier files
  // weren't in the scan. Read them from the beginning only at the transition.
  if (position.cursor) return { objects, next: await scan({ group: 'files' }) }
  for (const row of files.values()) {
    const next = append(row, 'files')
    if (next) return { objects, next }
  }
  return { objects }
}
