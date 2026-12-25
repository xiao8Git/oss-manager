import type { IncomingHttpHeaders } from 'node:http'

// Only object properties belong in the viewer. Never forward the entire
// HTTP exchange (cookies, request IDs, tokens, customer keys, etc.) to the UI.
const standard = [
  'Content-Type', 'Content-Length', 'Content-Disposition', 'Content-Encoding', 'Content-Language',
  'Cache-Control', 'Expires', 'Last-Modified', 'ETag', 'Content-MD5', 'Accept-Ranges', 'Content-Range'
]
const extensions = new Set([
  'storage-class', 'version-id', 'object-type', 'next-append-position', 'restore', 'archive-status',
  'expiration', 'replication-status', 'website-redirect-location', 'tagging-count', 'missing-meta',
  'server-side-encryption', 'server-side-encryption-bucket-key-enabled', 'server-side-encryption-customer-algorithm',
  'object-lock-mode', 'object-lock-retain-until-date', 'object-lock-legal-hold', 'mp-parts-count',
  'hash-crc64ecma', 'hash-sha1', 'content-sha1', 'checksum-type', 'checksum-crc32', 'checksum-crc32c',
  'checksum-crc64nvme', 'checksum-sha1', 'checksum-sha256', 'checksum-sha512', 'checksum-md5'
])

export function objectHeaders(raw: IncomingHttpHeaders, fallback?: Record<string, string>) {
  const fields = new Map<string, string>()
  const metadata = new Map<string, string>()
  const prefixes = new Set<string>()
  const extra: string[] = []
  for (const [name, value] of Object.entries(raw)) {
    if (value == null) continue
    const key = name.toLowerCase()
    const text = Array.isArray(value) ? value.join(', ') : String(value)
    const vendor = /^x-(?:amz|oss|cos|obs|oos|jdcloud)-/.exec(key)?.[0]
    if (key === 'x-ctyun-data-location') {
      fields.set(key, text)
      extra.push(key)
      continue
    }
    if (!vendor) {
      fields.set(key, text)
      continue
    }
    const suffix = key.slice(vendor.length)
    if (suffix.startsWith('meta-') && suffix.length > 5) {
      prefixes.add(vendor + 'meta-')
      metadata.set(key, text)
    } else if (extensions.has(suffix)) {
      fields.set(key, text)
      extra.push(key)
    }
  }
  const headers = new Map<string, string>()
  for (const name of [...standard, ...extra.sort()]) {
    const value = fields.get(name.toLowerCase())
    if (value != null) headers.set(name, value)
  }
  // A gateway can send both its own and S3's metadata headers. Keep full
  // names when prefixes differ so equal suffixes never overwrite each other.
  const metadataPrefix = prefixes.size === 1 ? [...prefixes][0] : undefined
  return {
    headers: Object.fromEntries(headers),
    metadata: metadata.size
      ? Object.fromEntries([...metadata].map(([name, value]) => [name.slice(metadataPrefix?.length ?? 0), value]))
      : fallback || {},
    metadataPrefix
  }
}
