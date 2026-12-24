import { once } from 'node:events'
import { createServer } from 'node:http'
import { draft } from '../shared/providers'

export const order = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))
export function oosKeys(count: number, prefix = '') {
  return Array.from({ length: count }, (_, i) => prefix + String(i).padStart(5, '0') + ' 文档+%2F#.txt')
}

// Local, GET-only OOS protocol fixture. Produce the two XML arrays separately
// even when files and directory prefixes interleave in the key order.
export async function oosServer(raw: string[], options: {
  cap?: number; mode?: 'normal' | 'false-end' | 'no-flag' | 'no-marker' | 'no-both' | 'loop' | 'deny-second'
  encoded?: boolean; inclusive?: boolean
  pause?: (prefix: string, limit: number, recursive: boolean) => boolean
} = {}) {
  const keys = [...raw].sort(order)
  const requests: { method: string; limit: number; marker: string; token: string; after: string; prefix: string; delimiter: string; v2: boolean }[] = []
  const tokens = new Map<string, string>()
  const cancelled: string[] = []
  const server = createServer((req, res) => {
    const params = new URL(req.url!, 'http://localhost').searchParams
    const limit = Number(params.get('max-keys'))
    const marker = params.get('marker') || ''
    const token = params.get('continuation-token') || ''
    const after = params.get('start-after') || ''
    const prefix = params.get('prefix') || ''
    const delimiter = params.get('delimiter') || ''
    const v2 = params.get('list-type') === '2'
    const from = v2 ? tokens.get(token) || after : marker
    const cap = Math.min(limit, options.cap || 1000)
    const encoded = options.encoded !== false && params.get('encoding-type') === 'url'
    const encode = (key: string) => encoded ? encodeURIComponent(key).replace(/%20/g, '+') : key
    requests.push({ method: req.method!, limit, marker, token, after, prefix, delimiter, v2 })
    res.setHeader('Content-Type', 'application/xml')
    if (req.method !== 'GET' || !limit || (token && !tokens.has(token))) return res.writeHead(400).end('<Error><Code>InvalidRequest</Code></Error>')
    if (options.pause?.(prefix, limit, !delimiter)) {
      res.once('close', () => cancelled.push(prefix))
      return
    }
    if (options.mode === 'deny-second' && from) return res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>')
    const entries = new Map<string, boolean>()
    for (const key of keys) {
      if (!key.startsWith(prefix)) continue
      const split = delimiter ? key.indexOf(delimiter, prefix.length) : -1
      const name = split === -1 ? key : key.slice(0, split + 1)
      if (from && options.mode !== 'loop' && order(name, from) < (options.inclusive ? 0 : 1)) continue
      entries.set(name, split !== -1)
      if (entries.size > cap) break
    }
    const rows = [...entries].slice(0, cap)
    const more = entries.size > cap
    const last = rows.at(-1)?.[0] || ''
    const continuation = 'opaque+/=%2F:' + Buffer.from(last).toString('base64')
    if (v2 && more) tokens.set(continuation, last)
    const signal = options.mode === 'no-flag' || options.mode === 'no-both' ? '' :
      '<IsTruncated>' + (options.mode !== 'false-end' && more) + '</IsTruncated>'
    const next = !more || ['false-end', 'no-marker', 'no-both'].includes(options.mode || '') ? '' :
      v2 ? '<NextContinuationToken>' + continuation + '</NextContinuationToken>' : '<NextMarker>' + encode(last) + '</NextMarker>'
    res.end('<ListBucketResult><Name>oos-test</Name><Prefix>' + encode(prefix) + '</Prefix>' +
      '<MaxKeys>' + cap + '</MaxKeys>' + (encoded ? '<EncodingType>url</EncodingType>' : '') + signal + next +
      rows.filter(([, folder]) => !folder).map(([key]) => '<Contents><Key>' + encode(key) +
        '</Key><Size>32</Size><LastModified>2026-01-01T00:00:00Z</LastModified><ETag>"demo"</ETag></Contents>').join('') +
      rows.filter(([, folder]) => folder).map(([name]) => '<CommonPrefixes><Prefix>' + encode(name) +
        '</Prefix></CommonPrefixes>').join('') + '</ListBucketResult>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('No port')
  const config = { ...draft('ctyun'), name: '天翼云分页验证', endpoint: 'http://127.0.0.1:' + addr.port,
    bucket: 'oos-test', pathStyle: true, readOnly: true, accessKey: 'local-oos-test', secretKey: 'local-oos-test-secret' }
  return { config, requests, cancelled, close() { server.close(); server.closeAllConnections() } }
}
