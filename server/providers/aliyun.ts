import OSS from 'ali-oss'
import { objectHeaders } from './headers'
import { copyHeaders } from './content-type'
import { aclOptions, type AclChange, type AclData, type AclTarget } from '../../shared/acl'
import type { Readable } from 'node:stream'
import { type AccessDomain, type Bucket, type Details, folder, type Page } from '../../shared/model'
import { CloudStore, cleanEtag, isoDate, nextMarker, UserError, InvalidListing, type Multipart, type Store, type Query } from '../store'

type ListBucketsResponse = {
  buckets?: { name: string; region: string; creationDate: string }[]
  isTruncated: boolean
  nextMarker?: string
}

export class AliyunStore extends CloudStore implements Store {
  private client(bucket = '', domain?: AccessDomain) {
    const c = this.config
    const endpoint = domain?.origin || c.endpoint
    const region = 'oss-' + this.region(bucket).replace(/^oss-/, '')
    return new OSS({
      accessKeyId: c.accessKey, accessKeySecret: c.secretKey,
      region, bucket: bucket || undefined, authorizationV4: true,
      ...(c.token && { stsToken: c.token }),
      ...(endpoint && { endpoint }),
      secure: !endpoint.startsWith('http:'), cname: !!domain || c.cname, timeout: 90000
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
      storageClass: h['x-oss-storage-class'] || 'Standard', ...objectHeaders(h, result.meta as Record<string, string>)
    }
  }
  async setContentType(bucket: string, file: Details, contentType: string, acl?: AclData) {
    // ali-oss copy() duplicates every supplied header as x-oss-copy-source-*,
    // including all custom metadata. Use its signed request API directly.
    const client = this.client(bucket) as OSS & {
      request(params: Record<string, unknown>): Promise<{ data?: { ETag?: string } }>
    }
    const headers = {
      ...copyHeaders('aliyun', file, contentType, acl),
      'x-oss-copy-source': '/' + bucket + '/' + encodeURIComponent(file.key),
      'x-oss-copy-source-if-match': '"' + file.etag + '"',
      'x-oss-metadata-directive': 'REPLACE'
    }
    const result = await client.request({
      method: 'PUT', bucket, object: file.key, headers, xmlResponse: true, successStatuses: [200]
    })
    if (!result.data?.ETag) throw new Error('InvalidCopyResponse')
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
  async readPolicy(bucket: string) {
    const result = await this.client(bucket).getBucketPolicy(bucket)
    // ali-oss returns a null policy for both 403 and 404. The response body
    // remains available on res.data, though the public typings omit it.
    if (result.status !== 200) {
      const body = (result.res as { data?: Buffer }).data?.toString() || ''
      const missing = result.status === 404 && /<Code>\s*NoSuchBucketPolicy\s*<\/Code>/.test(body)
      throw Object.assign(new Error('OSS'), { status: result.status, code: missing ? 'NoSuchBucketPolicy' : 'OssError' })
    }
    return (result.res as { data?: Buffer }).data?.toString() || JSON.stringify(result.policy)
  }
  async writePolicy(bucket: string, text: string) {
    await this.client(bucket).putBucketPolicy(bucket, JSON.parse(text))
  }
  async deletePolicy(bucket: string) {
    await this.client(bucket).deleteBucketPolicy(bucket)
  }
  async readAcl(ref: AclTarget): Promise<AclData> {
    const sdk = this.client(ref.bucket)
    // The Node SDK also returns owner and version headers omitted in @types.
    const result = (ref.scope === 'bucket' ? await sdk.getBucketACL(ref.bucket) : await sdk.getACL(ref.key)) as {
      acl: string; owner?: { id?: string }; res: { headers?: Record<string, string> }
    }
    const mode = aclOptions('aliyun', ref.scope).find(x => x === result.acl)
    if (!mode) throw new UserError('OSS 返回了无法识别的 ACL。')
    return { mode, owner: result.owner?.id || '', grants: [], versionId: result.res.headers?.['x-oss-version-id'] }
  }
  async writeAcl(ref: AclTarget, change: AclChange, current: AclData) {
    const sdk = this.client(ref.bucket)
    if (ref.scope === 'bucket') await sdk.putBucketACL(ref.bucket, change.mode as OSS.ACLType)
    else {
      // putACL accepts the object-only "default" preset and an optional versionId.
      await sdk.putACL(ref.key, change.mode as OSS.ACLType, { versionId: current.versionId } as OSS.RequestOptions)
    }
  }
  async sign(bucket: string, key: string, seconds: number, domain?: AccessDomain) {
    return this.client(bucket, domain).signatureUrlV4('GET', seconds, {}, key)
  }
}
