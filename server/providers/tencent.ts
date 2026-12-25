import COS from 'cos-nodejs-sdk-v5'
import { objectHeaders } from './headers'
import { copyHeaders } from './content-type'
import type { AclChange, AclData, AclTarget } from '../../shared/acl'
import { grantAcl, groupUri } from './grants'
import type { Readable } from 'node:stream'
import { folder, type AccessDomain, type ConnectionInput, type Page, type Bucket, type Details } from '../../shared/model'
import { CloudStore, cleanEtag, isoDate, nextMarker, UserError, InvalidListing, type Multipart, type Query, type Store } from '../store'

export class TencentStore extends CloudStore implements Store {
  private client: COS
  constructor(c: ConnectionInput) {
    super(c)
    const url = c.endpoint ? new URL(c.endpoint) : undefined
    this.client = new COS({
      SecretId: c.accessKey, SecretKey: c.secretKey, SecurityToken: c.token || undefined,
      Protocol: url?.protocol === 'http:' ? 'http:' : 'https:', Timeout: 90000,
      ...(url && {
        ServiceDomain: url.host, Domain: c.cname ? url.host : '{Bucket}.' + url.host
      })
    })
  }
  private base(Bucket: string) { return { Bucket, Region: this.region(Bucket) } }
  async buckets() {
    // getService() in SDK v3 discards NextMarker. Its signed request API keeps the whole XML envelope.
    type Entry = { Name: string; CreationDate: string; Location: string }
    type Envelope = { Buckets?: { Bucket?: Entry | Entry[] }; NextMarker?: string; IsTruncated?: string }
    const buckets: Bucket[] = []
    const seen = new Set<string>()
    let marker: string | undefined
    do {
      const result = await this.client.request({
        Method: 'GET', Url: (this.config.endpoint || 'https://service.cos.myqcloud.com') + '/',
        Query: { 'max-keys': '2000', ...(marker && { marker }) }
      })
      const data = result.ListAllMyBucketsResult as Envelope | undefined
      if (!data) throw new UserError('COS 未返回有效的桶列表，请检查访问地址。')
      const items = data.Buckets?.Bucket || []
      for (const b of Array.isArray(items) ? items : [items]) {
        buckets.push({ name: b.Name, region: b.Location || this.config.region, created: isoDate(b.CreationDate) })
      }
      marker = nextMarker(data.IsTruncated ?? !!data.NextMarker, data.NextMarker && String(data.NextMarker))
      if (marker && seen.has(marker)) throw new UserError('COS 存储桶分页标记重复。')
      if (marker) seen.add(marker)
    } while (marker)
    return this.remember(buckets)
  }
  async createBucket(bucket: string) { await this.client.putBucket(this.base(bucket)) }
  async deleteBucket(bucket: string) { await this.client.deleteBucket(this.base(bucket)) }
  async list(bucket: string, q: Query): Promise<Page> {
    const r = await this.client.getBucket({
      ...this.base(bucket), Prefix: q.prefix, MaxKeys: q.limit, Marker: q.cursor, Delimiter: q.recursive ? undefined : '/'
    })
    if (!r.Name && r.IsTruncated == null && !r.Contents?.length && !r.CommonPrefixes?.length) throw new InvalidListing()
    return {
      objects: [
        ...(r.CommonPrefixes || []).map(x => folder(x.Prefix)),
        ...(r.Contents || []).map(x => ({
          key: x.Key, size: Number(x.Size), folder: x.Key.endsWith('/'),
          modified: isoDate(x.LastModified), etag: cleanEtag(x.ETag), storageClass: x.StorageClass || 'STANDARD'
        }))
      ],
      next: nextMarker(r.IsTruncated, r.NextMarker, r.Contents?.at(-1)?.Key)
    }
  }
  async head(bucket: string, key: string) {
    const r = await this.client.headObject({ ...this.base(bucket), Key: key })
    const h = (r.headers || {}) as Record<string, string>
    return {
      key, folder: key.endsWith('/'), size: Number(h['content-length'] || 0),
      modified: isoDate(h['last-modified']), etag: cleanEtag(r.ETag || h.etag),
      contentType: h['content-type'] || 'application/octet-stream', storageClass: h['x-cos-storage-class'] || 'STANDARD',
      ...objectHeaders(h)
    }
  }
  async setContentType(bucket: string, file: Details, contentType: string, acl?: AclData) {
    // COS v3 retries putObjectCopy even on ambiguous 5xx responses. Use the
    // SDK's endpoint and signer for one PUT to avoid duplicating versions.
    const target = { ...this.base(bucket), Key: file.key }
    const url = new URL(this.client.getObjectUrl({ ...target, Sign: false }))
    if (decodeURIComponent(url.pathname) !== '/' + file.key || url.search)
      throw new UserError('无法确认 COS 原位复制的对象路径，已停止修改。')
    const headers: Record<string, string> = {
      ...copyHeaders('tencent', file, contentType, acl),
      'x-cos-copy-source': bucket + '.cos.' + target.Region + '.myqcloud.com/' + file.key.split('/').map(encodeURIComponent).join('/'),
      'x-cos-copy-source-if-match': '"' + file.etag + '"',
      'x-cos-metadata-directive': 'Replaced'
    }
    if (this.config.token) headers['x-cos-security-token'] = this.config.token
    headers.Authorization = this.client.getAuth({
      ...target, Method: 'PUT', Headers: { ...headers, Host: url.host }, Expires: 60
    })
    const response = await fetch(url, { method: 'PUT', headers, redirect: 'error', signal: AbortSignal.timeout(90000) })
    if (!response.ok) {
      await response.body?.cancel()
      throw Object.assign(new Error('COS'), { status: response.status })
    }
    // Copy can return HTTP 200 with an error document in the body.
    if (!/<CopyObjectResult[\s>]/.test(await response.text())) throw new Error('InvalidCopyResponse')
  }
  async read(bucket: string, Key: string, end?: number) {
    const stream = this.client.getObjectStream({
      ...this.base(bucket), Key, Range: end == null ? undefined : 'bytes=0-' + end
    }, err => { if (err) stream.destroy(Object.assign(new Error('COS'), err)) }) as Readable
    return stream
  }
  protected async single(bucket: string, Key: string, Body: Buffer, ContentType: string) {
    await this.client.putObject({ ...this.base(bucket), Key, Body, ContentType, ContentLength: Body.length })
  }
  protected async multipart(bucket: string, Key: string, ContentType: string): Promise<Multipart> {
    const client = this.client
    const target = { ...this.base(bucket), Key }
    const { UploadId } = await client.multipartInit({ ...target, ContentType })
    const base = { ...target, UploadId }
    return {
      upload: async (PartNumber, Body) => (await client.multipartUpload({ ...base, PartNumber, Body, ContentLength: Body.length })).ETag,
      async complete(parts) {
        await client.multipartComplete({ ...base, Parts: parts.map(p => ({ PartNumber: p.partNumber, ETag: p.etag })) })
      },
      async abort() { await client.multipartAbort(base) }
    }
  }
  async copy(bucket: string, from: string, Key: string) {
    const base = this.base(bucket)
    const CopySource = bucket + '.cos.' + base.Region + '.myqcloud.com/' + from.split('/').map(encodeURIComponent).join('/')
    await this.client.putObjectCopy({ ...base, Key, CopySource })
  }
  async remove(bucket: string, Key: string) { await this.client.deleteObject({ ...this.base(bucket), Key }) }
  async readPolicy(bucket: string) {
    const result = await this.client.getBucketPolicy(this.base(bucket))
    return JSON.stringify(result.Policy)
  }
  async writePolicy(bucket: string, text: string) {
    await this.client.putBucketPolicy({ ...this.base(bucket), Policy: JSON.parse(text) })
  }
  async deletePolicy(bucket: string) {
    await this.client.deleteBucketPolicy(this.base(bucket))
  }
  async readAcl(ref: AclTarget): Promise<AclData> {
    const base = this.base(ref.bucket)
    const result = ref.scope === 'bucket' ? await this.client.getBucketAcl(base)
      : await this.client.getObjectAcl({ ...base, Key: ref.key })
    const acl = grantAcl('tencent', ref, result)
    if (ref.scope === 'object' && (result.ACL === 'default' || !result.Grants.length)) acl.mode = 'default'
    return acl
  }
  async writeAcl(ref: AclTarget, change: AclChange, current: AclData) {
    const params = {
      ...this.base(ref.bucket),
      ...(change.mode === 'custom' ? {
        AccessControlPolicy: {
          Owner: { ID: current.owner },
          Grants: change.grants!.map(g => ({
            Grantee: g.kind === 'user' ? { ID: g.id } : { URI: groupUri('tencent', g.id) },
            Permission: g.permission
          }))
        }
      } : { ACL: change.mode })
    }
    if (ref.scope === 'bucket') await this.client.putBucketAcl(params as COS.PutBucketAclParams)
    else await this.client.putObjectAcl({ ...params, Key: ref.key } as COS.PutObjectAclParams)
  }
  async sign(bucket: string, Key: string, Expires: number, domain?: AccessDomain) {
    const custom = domain && new URL(domain.origin)
    const url = await new Promise<string>((resolve, reject) => {
      this.client.getObjectUrl({
        ...this.base(bucket), Key, Expires, Sign: true,
        ...(custom && { Domain: custom.host, Protocol: custom.protocol })
      }, (err, result) => err ? reject(err) : resolve(result.Url))
    })
    // COS SDK v3 appends the session token verbatim. Preserve the rest of the
    // signed query exactly while escaping '+', '&' and other token characters.
    const token = this.config.token
    const field = '&x-cos-security-token='
    if (token && url.endsWith(field + token)) return url.slice(0, -token.length) + encodeURIComponent(token)
    return url
  }
}
