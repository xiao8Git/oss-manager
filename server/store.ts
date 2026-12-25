import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import type { AccessDomain, Bucket, ConnectionInput, Details, Page } from '../shared/model'
import type { AclChange, AclData, AclTarget } from '../shared/acl'

export interface Query {
  prefix: string
  /** Hide the current folder marker while counting visible entries in the browser. */
  excludeKey?: string
  signal?: AbortSignal
  cursor?: string
  limit: number
  recursive: boolean
}
export interface StreamOptions {
  size: number
  contentType: string
  signal?: AbortSignal
  onProgress?: (bytes: number) => void
}
export interface Store {
  buckets(): Promise<Bucket[]>
  createBucket(name: string): Promise<void>
  deleteBucket(name: string): Promise<void>
  list(bucket: string, query: Query): Promise<Page>
  head(bucket: string, key: string): Promise<Details>
  setContentType(bucket: string, file: Details, contentType: string, acl?: AclData): Promise<void>
  read(bucket: string, key: string, end?: number): Promise<Readable>
  put(bucket: string, key: string, body: Readable, options: StreamOptions): Promise<void>
  copy(bucket: string, from: string, to: string): Promise<void>
  remove(bucket: string, key: string): Promise<void>
  sign(bucket: string, key: string, seconds: number, domain?: AccessDomain): Promise<string>
  readAcl?(target: AclTarget): Promise<AclData>
  writeAcl?(target: AclTarget, change: AclChange, current: AclData): Promise<void>
  readPolicy?(bucket: string): Promise<string>
  writePolicy?(bucket: string, text: string): Promise<void>
  deletePolicy?(bucket: string): Promise<void>
  close?(): void
}
export type Part = { partNumber: number; etag: string }
export interface Multipart {
  upload(number: number, data: Buffer): Promise<string>
  complete(parts: Part[]): Promise<void>
  abort(): Promise<void>
}
export class UserError extends Error {}
export class InvalidListing extends UserError {
  constructor() { super('服务端没有返回有效的对象存储列表。请使用 API 的 Endpoint，检查是否误填了管理控制台地址或端口。') }
}
export class NotFound extends UserError {
  constructor() { super('找不到该对象，可能已被移动或删除。') }
}

export function errorCode(e: unknown): string {
  const err = e as Record<string, any> | undefined
  return String(err?.error?.Code || err?.code || err?.Code || err?.name || '')
}
export function isMissing(e: unknown): boolean {
  const err = e as Record<string, any> | undefined
  return e instanceof NotFound || ['NoSuchKey', 'NotFound', 'NoSuchObject', 'NoSuchFile'].includes(errorCode(e)) ||
    [err?.status, err?.statusCode, err?.$metadata?.httpStatusCode].includes(404)
}
export function describeError(e: unknown): string {
  if (e instanceof UserError) return e.message
  const code = errorCode(e)
  const status = (e as any)?.status || (e as any)?.statusCode || (e as any)?.$metadata?.httpStatusCode
  const hint = /^[a-zA-Z0-9_.-]{2,65}$/.test(code) && code !== 'Error' ? '（' + code + '）' : ''
  if (code === 'NoSuchBucket') return '存储桶不存在，请检查桶名和地域。' + hint
  if (isMissing(e)) return '找不到指定的对象或存储桶。' + hint
  if (/InvalidAccessKey|InvalidSecret|Signature|Authorization|AuthFailure|InvalidToken|ExpiredToken|InvalidSecurity|TimeSkewed/.test(code))
    return '身份验证失败，请检查密钥、令牌、地域和本机时间。' + hint
  if (status === 403 || status === 401 || /Forbidden|AccessDenied/.test(code))
    return '没有访问权限，请检查密钥和授权范围。仅有单桶权限时请填写指定存储桶。' + hint
  if (/BucketAlready|BucketNotEmpty|Conflict/.test(code)) return '存储桶名称已占用，或桶内仍有对象和历史版本。' + hint
  if (/InvalidBucket/.test(code)) return '存储桶名称不符合服务商要求。' + hint
  if (/ETIMEDOUT|[Tt]imeout|AbortError/.test(code)) return '请求已超时或被取消，请检查网络和服务地址。' + hint
  if (/ECONN|ENOTFOUND|EHOST|EAI_|EPIPE|Networking|UnknownEndpoint|ENET/.test(code))
    return '无法连接对象存储服务，请检查 Endpoint、端口和网络。' + hint
  if (/SSL|TLS|CERT|VERIFY_LEAF/.test(code)) return '无法验证服务器证书，请检查 HTTPS 域名和证书。' + hint
  if (/LocationConstraint|PermanentRedirect|InvalidRegion/.test(code)) return '存储桶地域和访问地址不匹配。' + hint
  if (code === 'ENOSPC') return '磁盘空间不足，请清理空间后重试。'
  if (code === 'EACCES' || code === 'EPERM') return '无权写入该位置，请检查本机目录权限或文件占用情况。'
  return '操作失败，请检查访问权限、对象路径和服务地址。' + hint + (status ? ' HTTP ' + Number(status) : '')
}
export const isoDate = (value?: string | number | Date) => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toISOString() : undefined
export const cleanEtag = (value?: string) => value?.replace(/^"|"$/g, '')
export const isTrue = (value: unknown) => value === true || value === 'true'
export function nextMarker(hasMore: unknown, token?: string, fallback?: string) {
  if (!isTrue(hasMore)) return
  const next = token || fallback
  if (!next) throw new UserError('服务端没有返回下一页标记，已停止翻页。')
  return next
}
export const mimeType = (value: string) =>
  /^[\w.+-]+\/[\w.+-]+(?:; ?charset=[\w-]+)?$/i.test(value) ? value : 'application/octet-stream'

export const MB = 1024 * 1024
// A part can be sent again with the same upload ID and part number. Do not replay
// creation, completion, or deletes if a response may have been lost in transit.
async function uploadPart(session: Multipart, number: number, chunk: Buffer, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      return await session.upload(number, chunk)
    } catch (error) {
      const details = error as { status?: number; statusCode?: number; $metadata?: { httpStatusCode?: number } } | undefined
      const status = Number(details?.status || details?.statusCode || details?.$metadata?.httpStatusCode)
      const retry = [408, 429, 500, 502, 503, 504].includes(status) ||
        /^(ECONNRESET|ETIMEDOUT|EAI_AGAIN|EPIPE|TimeoutError|RequestTimeout|SlowDown|ServiceUnavailable)$/.test(errorCode(error))
      if (attempt >= 2 || !retry) throw error
      await delay(300 * 2 ** attempt + Math.random() * 150, undefined, { signal })
    }
  }
}

// Work on one bounded part at a time. Requests for different files can run concurrently.
export async function* chunks(stream: Readable, size: number, block: number, signal?: AbortSignal) {
  let buf = Buffer.allocUnsafe(Math.min(size, block))
  let index = 0
  let total = 0
  for await (const data of stream) {
    signal?.throwIfAborted()
    const part = Buffer.isBuffer(data) ? data : Buffer.from(data)
    if (total + part.length > size) throw new UserError('传输长度与声明的文件大小不符。')
    for (let offset = 0; offset < part.length;) {
      const count = part.copy(buf, index, offset)
      index += count
      offset += count
      total += count
      if (index === buf.length) {
        yield buf
        index = 0
        buf = Buffer.allocUnsafe(Math.min(size - total, block))
      }
    }
  }
  if (total !== size) throw new UserError('文件传输不完整，请重试。')
  if (!size) yield Buffer.alloc(0)
}

export abstract class CloudStore {
  protected regions = new Map<string, string>()
  constructor(protected config: ConnectionInput) {}
  protected region(bucket: string) { return this.regions.get(bucket) || this.config.region }
  protected remember(buckets: Bucket[]) {
    for (const b of buckets) if (b.region) this.regions.set(b.name, b.region)
    return buckets
  }
  protected abstract single(bucket: string, key: string, body: Buffer, type: string): Promise<void>
  protected abstract multipart(bucket: string, key: string, type: string): Promise<Multipart>
  async put(bucket: string, key: string, body: Readable, opts: StreamOptions) {
    const { size, contentType, onProgress, signal } = opts
    const block = Math.max(8, Math.ceil(size / 10000 / MB)) * MB
    if (block > 128 * MB) throw new UserError('文件超出当前客户端的分片大小限制。')
    signal?.throwIfAborted()
    if (size <= block) {
      let data: Buffer | undefined
      for await (const chunk of chunks(body, size, block, signal)) data = chunk
      signal?.throwIfAborted()
      if (data) await this.single(bucket, key, data, contentType)
      onProgress?.(size)
      return
    }
    const session = await this.multipart(bucket, key, contentType)
    const parts: Part[] = []
    let loaded = 0
    try {
      for await (const chunk of chunks(body, size, block, signal)) {
        signal?.throwIfAborted()
        const partNumber = parts.length + 1
        const etag = await uploadPart(session, partNumber, chunk, signal)
        if (!etag) throw new UserError('分片上传未返回 ETag，已中止上传。')
        parts.push({ partNumber, etag })
        loaded += chunk.length
        onProgress?.(loaded)
      }
      signal?.throwIfAborted()
      await session.complete(parts)
    } catch (error) {
      await session.abort().catch(() => {})
      throw error
    }
  }
}
