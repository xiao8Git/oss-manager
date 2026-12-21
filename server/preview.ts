import { extname } from 'node:path'
import { lookup } from 'mime-types'
import type { ItemRef, Preview } from '../shared/model'
import { MB, type Store, UserError } from './store'

const textTypes = new Set(('txt md mdx csv tsv json jsonl ndjson xml yaml yml conf config properties toml env css scss js jsx ts tsx py java rs c cpp h hpp go log html htm sh bat ps1 sql vue svelte ini svg graphql rb php swift kotlin kt r').split(' '))
const binary: Record<string, Preview['type']> = {
  png: 'image', bmp: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image', ico: 'image',
  pdf: 'pdf', mp3: 'audio', flac: 'audio', ogg: 'audio', wav: 'audio', m4a: 'audio', mp4: 'video', webm: 'video'
}
export async function preview(store: Store, ref: ItemRef): Promise<Preview> {
  const { bucket, key } = ref
  const details = await store.head(bucket, key)
  const ext = extname(key).slice(1).toLowerCase()
  const type = Object.hasOwn(binary, ext) ? binary[ext]
    : (textTypes.has(ext) || /^(text\/|application\/(?:json|xml|x-yaml))/.test(details.contentType)) ? 'text' : undefined
  if (!type) throw new UserError('暂不支持预览此格式，可下载后使用本机软件打开。')
  const cap = type === 'text' ? MB : 24 * MB
  const truncated = details.size > cap
  if (truncated && type !== 'text') throw new UserError('文件超过 24 MB，请下载后查看。')
  const stream = await store.read(bucket, key, truncated ? cap - 1 : undefined)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.length
    if (bytes > cap) throw new UserError('文件超过预览大小限制。')
    chunks.push(chunk)
  }
  const data = Buffer.concat(chunks)
  if (bytes !== Math.min(cap, details.size)) throw new UserError('预览内容不完整，请刷新后重试。')
  if (type === 'text') {
    try {
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data, { stream: truncated })
      if (content.includes('\0')) throw new Error()
      return { type, content, mime: 'text/plain', truncated, etag: details.etag }
    } catch {
      throw new UserError('该文件不是 UTF-8 文本，请下载后查看。')
    }
  }
  return { type, mime: lookup(key) || 'application/octet-stream', truncated, content: data.toString('base64') }
}
