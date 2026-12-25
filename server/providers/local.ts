import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { lookup } from 'mime-types'
import { type Bucket, type Details, type ObjectItem, folder } from '../../shared/model'
import { atomicJSON } from '../disk'
import { chunks, MB, NotFound, UserError, type Store, type Query, type StreamOptions } from '../store'

type Stored = Details & { blob: string }
type LocalBucket = Bucket & { items: Stored[] }
const now = () => new Date().toISOString()

// Object names never become filesystem paths, even when copied from a remote bucket.
export class LocalStore implements Store {
  private readonly index: string
  private data: LocalBucket[]
  constructor(private root: string, samples: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.index = join(root, 'objects.json')
    if (existsSync(this.index)) {
      this.data = JSON.parse(readFileSync(this.index, 'utf8'))
    } else {
      this.data = this.seed(samples)
      atomicJSON(this.index, this.data)
    }
  }
  private blobPath(blob: string) {
    if (!/^[a-f\d-]{36}$/.test(blob)) throw new UserError('本地对象索引异常。')
    return join(this.root, blob + '.bin')
  }
  private seed(samples: string) {
    const buckets = ['design-assets', 'app-backups', 'media-library', 'access-logs']
      .map((name): LocalBucket => ({ name, region: '本机', created: now(), items: [] }))
    const file = (name: string) => readFileSync(join(samples, name))
    const colors = JSON.stringify({ brand: '#346BFA', text: '#18233D', surface: '#FFFFFF', success: '#20B57D' }, null, 2)
    const catalog = '\uFEFF文件名,用途,格式\r\n山湖暮色,桌面壁纸,PNG\r\nCloudDock,应用图标,SVG\r\n品牌配色,主题设置,JSON\r\n'
    const add = (idx: number, key: string, content: Buffer | string = '') => {
      const data = Buffer.from(content)
      const blob = randomUUID()
      writeFileSync(this.blobPath(blob), data, { mode: 0o600 })
      buckets[idx].items.push({
        key, blob, folder: key.endsWith('/'), size: data.length,
        contentType: lookup(key) || 'application/octet-stream', modified: now(),
        etag: createHash('sha256').update(data).digest('hex'), storageClass: 'STANDARD'
      })
    }
    add(0, '产品设计/')
    add(0, '产品设计/品牌配色.json', colors)
    add(0, '产品设计/图标/CloudDock.svg', file('logo.svg'))
    add(0, '品牌资源/')
    add(0, '品牌资源/CloudDock.svg', file('logo.svg'))
    add(0, '网站素材/')
    add(0, '网站素材/banner.jpg', file('thumbnail.jpg'))
    add(0, '项目归档/')
    add(0, '项目归档/品牌图标.zip', file('icons.zip'))
    add(0, '山湖暮色.png', file('cover.png'))
    add(0, '设计资源清单.csv', catalog)
    add(0, '品牌图标.zip', file('icons.zip'))
    add(0, 'theme-config.json', colors)
    add(0, 'README.md', [
      '# CloudDock 本地工作区', '', '这些是保存在本机的示例文件，可自由修改或删除。',
      '打开「连接管理」即可添加真实的对象存储账号。', '',
      '## 试一试', '', '- 双击文件预览内容，文本文件可以直接编辑。', '- 拖入文件或文件夹来上传。', '- 右击项目可复制、移动、重命名或删除。',
      '- 选中多个项目，点击下载，客户端会打包为 ZIP。', ''
    ].join('\n'))
    add(1, 'config/theme-config.json', colors)
    add(2, '壁纸/山湖暮色.jpg', file('thumbnail.jpg'))
    add(3, 'README.txt', '此桶用于演示日志文件的存放方式。这里不会自动收集您的访问记录。')
    return buckets
  }
  private commit(data: LocalBucket[]) {
    atomicJSON(this.index, data)
    this.data = data
  }
  private bucket(name: string) {
    const bucket = this.data.find(b => b.name === name)
    if (!bucket) throw new UserError('找不到本地存储桶。')
    return bucket
  }
  private object(bucket: string, key: string) {
    const item = this.bucket(bucket).items.find(x => x.key === key)
    if (!item) throw new NotFound()
    return item
  }
  private update(bucket: string, key: string, item?: Stored) {
    const original = this.bucket(bucket)
    const previous = original.items.find(x => x.key === key)
    const items = original.items.filter(x => x.key !== key)
    if (item) items.push(item)
    this.commit(this.data.map(b => b === original ? { ...b, items } : b))
    // A local copy can share immutable bytes with its source.
    if (previous && !this.data.some(b => b.items.some(x => x.blob === previous.blob))) {
      void unlink(this.blobPath(previous.blob)).catch(() => {})
    }
  }
  async buckets() { return this.data.map(({ items: _, ...b }) => b) }
  async createBucket(name: string) {
    if (this.data.some(b => b.name === name)) throw new UserError('同名存储桶已存在。')
    this.commit([...this.data, { name, region: '本机', created: now(), items: [] }])
  }
  async deleteBucket(name: string) {
    if (this.bucket(name).items.length) throw new UserError('请先清空存储桶再删除。')
    this.commit(this.data.filter(b => b.name !== name))
  }
  async list(bucket: string, q: Query) {
    const all = new Map<string, ObjectItem>()
    for (const { blob: _, contentType: __, ...x } of this.bucket(bucket).items) {
      if (!x.key.startsWith(q.prefix)) continue
      const end = x.key.indexOf('/', q.prefix.length)
      const prefix = x.key.slice(0, end + 1)
      if (!q.recursive && end !== -1) {
        if (!all.has(prefix) || prefix === x.key) all.set(prefix, prefix === x.key ? x : folder(prefix))
      } else all.set(x.key, x)
    }
    const sorted = [...all.values()].filter(x => !q.cursor || x.key > q.cursor).sort((a, b) => a.key < b.key ? -1 : 1)
    const objects = sorted.slice(0, q.limit)
    return { objects, next: sorted.length > q.limit ? objects.at(-1)?.key : undefined }
  }
  async head(bucket: string, key: string) {
    const { blob: _, ...details } = this.object(bucket, key)
    return {
      ...details,
      headers: {
        'Content-Type': details.contentType, 'Content-Length': String(details.size),
        ...(details.modified && { 'Last-Modified': new Date(details.modified).toUTCString() }),
        ...(details.etag && { ETag: details.etag })
      }
    }
  }
  async setContentType(bucket: string, file: Details, contentType: string) {
    const item = this.object(bucket, file.key)
    if (item.etag !== file.etag || item.contentType !== file.contentType || item.modified !== file.modified)
      throw new UserError('对象已变化，请刷新后重试。')
    this.update(bucket, file.key, { ...item, contentType, modified: now() })
  }
  async read(bucket: string, key: string, end?: number) {
    return createReadStream(this.blobPath(this.object(bucket, key).blob), { end })
  }
  async put(bucket: string, key: string, body: Readable, { contentType, size, signal, onProgress }: StreamOptions) {
    this.bucket(bucket)
    const blob = randomUUID()
    const path = this.blobPath(blob)
    const hash = createHash('sha256')
    const handle = await open(path, 'wx', 0o600)
    let loaded = 0
    try {
      try {
        for await (const chunk of chunks(body, size, MB, signal)) {
          await handle.writeFile(chunk)
          hash.update(chunk)
          loaded += chunk.length
          onProgress?.(loaded)
        }
        await handle.sync()
      } finally {
        await handle.close()
      }
      signal?.throwIfAborted()
      this.update(bucket, key, {
        blob, key, size, contentType, folder: key.endsWith('/'), storageClass: 'STANDARD',
        modified: now(), etag: hash.digest('hex')
      })
    } catch (e) {
      rmSync(path, { force: true })
      throw e
    }
  }
  async copy(bucket: string, from: string, to: string) {
    this.update(bucket, to, { ...this.object(bucket, from), key: to, modified: now() })
  }
  async remove(bucket: string, key: string) {
    this.object(bucket, key)
    this.update(bucket, key)
  }
  async sign(): Promise<string> { throw new UserError('本地对象没有公网地址。请连接云服务后生成临时链接。') }
}
