import type { Args, Method, Result, Upload } from '../shared/model'

const headers = { 'X-CloudDock-Client': '1' }
export const message = (error: unknown) => error instanceof Error ? error.message : '请求失败，请稍后重试。'

async function send<T>(method: string, init: RequestInit): Promise<T> {
  let response
  try { response = await fetch('/api/' + method, { method: 'POST', ...init }) }
  catch {
    if (init.signal?.aborted) throw new Error('已取消')
    throw new Error('本机服务连接中断，请检查应用是否仍在运行。')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || data.error) throw new Error(data?.error || '请求失败，请重试。')
  return data.result as T
}
export function call<K extends Method>(method: K, input: Args<K>, signal?: AbortSignal) {
  return send<Result<K>>(method, {
    headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input ?? null), signal
  })
}
export function upload(input: Upload, body: File, signal: AbortSignal) {
  return send<void>('upload', {
    headers: { ...headers, 'X-CloudDock-Upload': encodeURIComponent(JSON.stringify(input)) }, body, signal
  })
}
export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text) }
  catch { throw new Error('无法访问剪贴板，请检查系统权限。') }
}
