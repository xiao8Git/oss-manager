import { useCallback, useEffect, useRef, useState } from 'react'
import { parentOf, type Place } from '../shared/model'
import { call, message } from './api'

interface FolderPage {
  keys: string[]
  next?: string
  loading?: boolean
  error?: string
  seen: Set<string>
}

// A bucket may contain thousands of regular files before its first subfolder.
// Skip file-only pages in bounded groups and keep the real service cursor so
// that expanding the tree never requires downloading a whole bucket at once.
export function useFolders({ profileId, bucket, prefix }: Place, version = 0, limit = 500) {
  const [page, setPage] = useState<FolderPage>({ keys: [], loading: true, seen: new Set() })
  const active = useRef<AbortController | null>(null)
  const load = useCallback(async (base: FolderPage) => {
    active.current?.abort()
    const ctl = active.current = new AbortController()
    if (!bucket) { setPage(base); return }
    setPage({ ...base, error: undefined, loading: true })
    const keys = new Set(base.keys)
    const seen = new Set(base.seen)
    let cursor = base.next
    try {
      for (let i = 0; i < 3; i++) {
        const result = await call('list', { profileId, bucket, prefix, limit, cursor, foldersFirst: false }, ctl.signal)
        if (ctl.signal.aborted) return
        for (const item of result.objects) {
          if (item.folder && item.key.endsWith('/') && item.key !== prefix && parentOf(item.key) === prefix) keys.add(item.key)
        }
        cursor = result.next
        if (!cursor) break
        if (seen.has(cursor)) throw new Error('分页标记重复，请刷新目录。')
        seen.add(cursor)
        if (keys.size > base.keys.length) break
      }
      setPage({ keys: [...keys], next: cursor, seen })
    } catch (error) {
      if (!ctl.signal.aborted) setPage({ ...base, loading: false, error: message(error) })
    }
  }, [profileId, bucket, prefix, version, limit])
  useEffect(() => {
    void load({ keys: [], seen: new Set() })
    return () => active.current?.abort()
  }, [load])
  return { ...page, more: () => { if (!page.loading) void load(page) } }
}
