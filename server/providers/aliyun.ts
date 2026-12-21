import OSS from 'ali-oss'
import type { Readable } from 'node:stream'
import { type Bucket, folder, type Page } from '../../shared/model'
import { CloudStore, cleanEtag, isoDate, nextMarker, UserError, InvalidListing, type Multipart, type Store, type Query } from '../store'

type ListBucketsResponse = {
  buckets?: { name: string; region: string; creationDate: string }[]
  isTruncated: boolean
  nextMarker?: string
}

export class AliyunStore extends CloudStore implements Store {
  private client(bucket = '') {
    const c = this.config
    const region = 'oss-' + this.region(bucket).replace(/^oss-/, '')
    return new OSS({
      accessKeyId: c.accessKey, accessKeySecret: c.secretKey,
      region, bucket: bucket || undefined, authorizationV4: true,
      ...(c.token && { stsToken: c.token }),
      ...(c.endpoint && { endpoint: c.endpoint }),
      secure: !c.endpoint.startsWith('http:'), cname: c.cname, timeout: 90000
    })
  }
  async buckets() {
    const client = this.client()
    const buckets: Bucket[] = []
    let marker: string | undefined
    do {
      // The package returns an envelope, despite the old array signature in @types.
      const r = await client.listBuckets({ ...(marker && { marker }), 'max-keys': 1000 }).catch(e => {
        if (e instanceof TypeError && /reading 'ID'/.test(e.message)) throw new InvalidListing()
        throw e
      }) as unknown as ListBucketsResponse
      for (const b of r.buckets || []) {
        buckets.push({ name: b.name, region: b.region?.replace(/^oss-/, '') || this.config.region, created: isoDate(b.creationDate) })
      }
      if (marker && marker === r.nextMarker) throw new UserError('存储桶分页标记重复。')
      marker = nextMarker(r.isTruncated, r.nextMarker)
    } while (marker)
    return this.remember(buckets)
  }
  async createBucket(name: string) { await this.client().putBucket(name) }
  async deleteBucket(name: string) { await this.client(name).deleteBucket(name) }
  async list(bucket: string, q: Query): Promise<Page> {
    const r = await this.client(bucket).listV2({
      prefix: q.prefix, 'max-keys': q.limit, ...(q.cursor && { 'continuation-token': q.cursor }),
      ...(!q.recursive && { delimiter: '/' })
    })
    const headers = r.res.headers as Record<string, string>
    if (/^text\/html/i.test(headers['content-type']) || (!r.objects?.length && !r.prefixes?.length &&
        (r.keyCount == null || !Number.isFinite(Number(r.keyCount))))) throw new InvalidListing()
    return {
      objects: [
        ...(r.prefixes || []).map(folder),
        ...(r.objects || []).map(x => ({
          key: x.name, folder: x.name.endsWith('/'), modified: isoDate(x.lastModified),
          size: Number(x.size), etag: cleanEtag(x.etag), storageClass: x.storageClass || 'Standard'
        }))
      ],
      next: nextMarker(r.isTruncated, r.nextContinuationToken)
    }
  }
  async head(bucket: string, key: string) {
    const result = await this.client(bucket).head(key)
    const h = result.res.headers as Record<string, string>
    return {
      key, folder: key.endsWith('/'), size: Number(h['content-length'] || 0), modified: isoDate(h['last-modified']),
      etag: cleanEtag(h.etag), contentType: h['content-type'] || 'application/octet-stream',
      storageClass: h['x-oss-storage-class'] || 'Standard', metadata: result.meta as Record<string, string>
    }
  }
  async read(bucket: string, key: string, end?: number) {
    const r = await this.client(bucket).getStream(key, end == null ? {} : { headers: { Range: 'bytes=0-' + end } })
    if (!r.stream) throw new UserError('OSS 未返回文件流。')
    return r.stream as Readable
  }
  protected async single(bucket: string, key: string, body: Buffer, mime: string) {
    await this.client(bucket).put(key, body, { mime })
  }
  protected async multipart(bucket: string, key: string, mime: string): Promise<Multipart> {
    const client = this.client(bucket)
    const { uploadId } = await client.initMultipartUpload(key, { mime })
    return {
      upload: async (n, body) => (await client.uploadPart(key, uploadId, n, body, 0, body.length)).etag,
      async complete(parts) {
        await client.completeMultipartUpload(key, uploadId, parts.map(p => ({ number: p.partNumber, etag: p.etag })))
      },
      async abort() { await client.abortMultipartUpload(key, uploadId) }
    }
  }
  async copy(bucket: string, from: string, to: string) { await this.client(bucket).copy(to, from) }
  async remove(bucket: string, key: string) { await this.client(bucket).delete(key) }
  async sign(bucket: string, key: string, seconds: number) {
    return this.client(bucket).signatureUrlV4('GET', seconds, {}, key)
  }
}
