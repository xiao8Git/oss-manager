import { useEffect, useRef, useState } from 'react'
import type { Place, Profile, ObjectItem, LocationRef, Settings } from '../shared/model'
export type { Settings } from '../shared/model'
import { providers } from '../shared/providers'

export type Tab = 'objects' | 'connections' | 'transfers'
export type Toast = (text: string, state?: 'success' | 'error' | 'info') => void
export type Favorite = Place
export const initialSettings: Settings = { theme: 'light', compact: false, parallel: 3, page: 100, view: 'list' }
export function read<T>(name: string, initial: T): T {
  try {
    const json = localStorage.getItem('dock:' + name)
    return json ? JSON.parse(json) as T : initial
  } catch { return initial }
}
export function useSaved<T>(name: string, initial: T) {
  const [value, setValue] = useState<T>(() => read(name, initial))
  useEffect(() => {
    try { localStorage.setItem('dock:' + name, JSON.stringify(value)) } catch { /* session only */ }
  }, [name, value])
  return [value, setValue] as const
}

export function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}
export function useRequest<T>(load: (signal: AbortSignal) => Promise<T>, dependencies: unknown[]) {
  const [result, setResult] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  useEffect(() => {
    const controller = new AbortController()
    setResult({ loading: true })
    load(controller.signal).then(
      data => { if (!controller.signal.aborted) setResult({ data, loading: false }) },
      error => { if (!controller.signal.aborted) setResult({ error: error.message, loading: false }) }
    )
    return () => controller.abort()
  }, dependencies)
  function updateData(map: (value: T) => T) {
    setResult(prev => prev.data == null ? prev : { ...prev, data: map(prev.data) })
  }
  return { ...result, updateData }
}
export const sameBucket = (a: LocationRef, b: LocationRef) => a.profileId === b.profileId && a.bucket === b.bucket
export const samePlace = (a: Place, b: Place) => sameBucket(a, b) && a.prefix === b.prefix
export const objectPath = (profile: Profile, bucket: string, key: string) => providers[profile.provider].scheme + '://' + bucket + '/' + key

export function storageName(item: ObjectItem): string {
  if (item.folder) return '—'
  const names: Record<string, string> = {
    STANDARD: '标准存储', STANDARD_IA: '低频访问', ONEZONE_IA: '单区低频', IA: '低频访问',
    WARM: '低频访问', COLD: '归档存储', ARCHIVE: '归档存储', GLACIER: '归档存储',
    DEEP_ARCHIVE: '深度归档', COLDARCHIVE: '冷归档', INTELLIGENT_TIERING: '智能分层'
  }
  return names[item.storageClass?.toUpperCase() || ''] || item.storageClass || '—'
}
