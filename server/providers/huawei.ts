import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { objectHeaders } from './headers'
import type { AclChange, AclData, AclTarget } from '../../shared/acl'
import { grantAcl, type NativeGrant } from './grants'
import { folder, type AccessDomain, type Details, type Page, type Bucket } from '../../shared/model'
import { providers } from '../../shared/providers'
import { CloudStore, cleanEtag, isoDate, nextMarker, UserError, InvalidListing, type Multipart, type Query, type Store } from '../store'

// OBS returns HTTP failures as resolved results. Normalize them at the SDK boundary.
interface ObsData {
  Policy?: string
  Owner?: { ID?: string; Name?: string }
  Grants?: NativeGrant[]
  GrantsV2?: NativeGrant[]
  VersionId?: string
  Delivered?: string | boolean
  Bucket?: string
  Buckets?: { BucketName: string; Location?: string; CreationDate: string }[]
  CommonPrefixes?: { Prefix: string }[]
  Contents?: { Key: string; Size: number; LastModified: string; StorageClass: string; ETag: string }[]
  IsTruncated?: string | boolean
  NextMarker?: string
  Content?: Readable
  ContentType?: string
  ContentLength?: number
  LastModified?: string
  StorageClass?: string
  Metadata?: Record<string, string>
  ETag?: string
  UploadId?: string
}
type ObsMethod = 'listBuckets' | 'createBucket' | 'deleteBucket' | 'listObjects' | 'getObjectMetadata' |
  'getObject' | 'putObject' | 'initiateMultipartUpload' | 'uploadPart' | 'completeMultipartUpload' |
  'abortMultipartUpload' | 'copyObject' | 'deleteObject' | 'getBucketPolicy' | 'setBucketPolicy' | 'deleteBucketPolicy' |
  'getBucketAcl' | 'getObjectAcl' | 'setBucketAcl' | 'setObjectAcl'
type ObsClient = Record<ObsMethod, (args: Record<string, unknown>) => Promise<{
  CommonMsg: { Status: number; Code?: string }
  InterfaceResult?: ObsData
}>> & {
  close(): void
  createSignedUrlSync(args: Record<string, unknown>): { SignedUrl: string }
}
const OBS = require('esdk-obs-nodejs') as new (args: Record<string, unknown>) => ObsClient

export class HuaweiStore extends CloudStore implements Store {
  private clients = new Map<string, ObsClient>()
  private client(bucket: string, domain?: AccessDomain) {
    const c = this.config
    const region = this.region(bucket)
    let sdk = domain ? undefined : this.clients.get(region)
    if (!sdk) {
      sdk = new OBS({
        access_key_id: c.accessKey, secret_access_key: c.secretKey, security_token: c.token || undefined,
        server: domain?.origin || c.endpoint || providers.huawei.endpoint(region), region,
        path_style: !domain && c.pathStyle, is_cname: !!domain,
        timeout: 90, max_retry_count: 1, ssl_verify: true, verify_host_name: true
      })
      if (!domain) this.clients.set(region, sdk)
    }
    return sdk
  }
  close() { for (const sdk of this.clients.values()) sdk.close() }
  private async run(method: ObsMethod, bucket: string, values: Record<string, unknown> = {}) {
    const result = await this.client(bucket)[method]({ ...(bucket && { Bucket: bucket }), ...values })
    const status = Number(result?.CommonMsg?.Status)
    if (!(status >= 200 && status < 300)) {
      throw Object.assign(new Error('OBS'), { status, code: result?.CommonMsg?.Code || 'ObsError' })
    }
    return result.InterfaceResult || {}
  }
  async buckets() {
    const buckets: Bucket[] = []
    let marker: string | undefined
    do {
      const r = await this.run('listBuckets', '', { MaxKeys: 1000, ...(marker && { Marker: marker }) })
      if (!r.Buckets?.length && !r.Owner?.ID && !r.Owner?.Name && !String(r.IsTruncated ?? '')) throw new InvalidListing()
      for (const b of r.Buckets || []) {
        buckets.push({ name: b.BucketName, region: b.Location || this.config.region, created: isoDate(b.CreationDate) })
      }
      if (marker && marker === r.NextMarker) throw new UserError('存储桶分页标记重复。')
      marker = nextMarker(r.IsTruncated, r.NextMarker)
    } while (marker)
    return this.remember(buckets)
  }
  async createBucket(bucket: string) { await this.run('createBucket', bucket, { Location: this.config.region }) }
  async deleteBucket(bucket: string) { await this.run('deleteBucket', bucket) }
  async list(bucket: string, q: Query): Promise<Page> {
    const r = await this.run('listObjects', bucket, {
      Prefix: q.prefix, MaxKeys: q.limit, ...(q.cursor && { Marker: q.cursor }), ...(!q.recursive && { Delimiter: '/' })
    })
    if (!r.Bucket && !String(r.IsTruncated ?? '') && !r.Contents?.length && !r.CommonPrefixes?.length) throw new InvalidListing()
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
    // Depending on signature negotiation, the SDK's parsed Metadata can
    // contain only x-amz-meta-* even when OBS actually returned x-obs-meta-*.
    let headers: IncomingMessage['headers'] = {}
    const x = await this.run('getObjectMetadata', bucket, {
      Key: key, ResponseHook: (res: IncomingMessage) => { headers = res.headers }
    })
    const properties = objectHeaders(headers, x.Metadata)
    return {
      key, folder: key.endsWith('/'), size: Number(x.ContentLength || 0), modified: isoDate(x.LastModified),
      etag: cleanEtag(x.ETag), contentType: x.ContentType || 'application/octet-stream',
      storageClass: x.StorageClass || properties.headers['x-obs-storage-class'] || 'STANDARD', ...properties
    }
  }
  async setContentType(Bucket: string, file: Details, contentType: string) {
    // SetObjectMetadata (PUT ?metadata) leaves other standard fields alone
    // with REPLACE_NEW, but requires all custom metadata to be sent again.
    // The SDK's high-level setter URL-encodes raw HEAD values a second time.
    // Sign the exact headers with the OBS SDK and send a bodyless request.
    const prefix = this.config.pathStyle ? 'x-amz-' : 'x-obs-'
    const headers: Record<string, string> = {
      'Content-Type': contentType, [prefix + 'metadata-directive']: 'REPLACE_NEW', 'If-Match': '"' + file.etag + '"'
    }
    for (const [key, value] of Object.entries(file.metadata || {})) headers[prefix + 'meta-' + key] = value
    const versionId = file.headers?.['x-obs-version-id'] || file.headers?.['x-amz-version-id']
    const { SignedUrl } = this.client(Bucket).createSignedUrlSync({
      Method: 'PUT', Bucket, Key: file.key, SpecialParam: 'metadata', Expires: 60, Headers: headers,
      ...(versionId && versionId !== 'null' && { QueryParams: { versionId } })
    })
    const url = new URL(SignedUrl)
    const path = '/' + (this.config.pathStyle ? Bucket + '/' : '') + file.key
    if (!url.searchParams.has('metadata') || decodeURIComponent(url.pathname) !== path)
      throw new UserError('无法确认 OBS 元数据接口的对象路径，已停止修改。')
    const response = await fetch(url, { method: 'PUT', headers, redirect: 'error', signal: AbortSignal.timeout(90000) })
    await response.body?.cancel()
    if (!response.ok) throw Object.assign(new Error('OBS'), { status: response.status })
  }
  async read(bucket: string, Key: string, end?: number) {
    const result = await this.run('getObject', bucket, {
      Key, SaveAsStream: true, ...(end != null && { Range: 'bytes=0-' + end })
    })
    if (!(result.Content instanceof Readable)) throw new UserError('OBS 未返回文件流。')
    return result.Content
  }
  protected async single(bucket: string, Key: string, Body: Buffer, ContentType: string) {
    await this.run('putObject', bucket, { Key, Body, ContentType, ContentLength: Body.length })
  }
  protected async multipart(bucket: string, Key: string, ContentType: string): Promise<Multipart> {
    const { UploadId } = await this.run('initiateMultipartUpload', bucket, { Key, ContentType })
    if (!UploadId) throw new UserError('OBS 无法初始化分片上传。')
    return {
      upload: async (PartNumber, Body) => (await this.run('uploadPart', bucket, { Key, UploadId, PartNumber, Body, ContentLength: Body.length })).ETag!,
      complete: async parts => {
        await this.run('completeMultipartUpload', bucket, { Key, UploadId, Parts: parts.map(p => ({ PartNumber: p.partNumber, ETag: p.etag })) })
      },
      abort: async () => { await this.run('abortMultipartUpload', bucket, { Key, UploadId }) }
    }
  }
  async copy(bucket: string, from: string, Key: string) {
    await this.run('copyObject', bucket, { Key, CopySource: bucket + '/' + from })
  }
  async remove(bucket: string, Key: string) { await this.run('deleteObject', bucket, { Key }) }
  async readPolicy(bucket: string) {
    return (await this.run('getBucketPolicy', bucket)).Policy || ''
  }
  async writePolicy(bucket: string, Policy: string) {
    await this.run('setBucketPolicy', bucket, { Policy })
  }
  async deletePolicy(bucket: string) {
    await this.run('deleteBucketPolicy', bucket)
  }
  async readAcl(ref: AclTarget): Promise<AclData> {
    const data = ref.scope === 'bucket' ? await this.run('getBucketAcl', ref.bucket)
      : await this.run('getObjectAcl', ref.bucket, { Key: ref.key })
    const grants = data.Grants?.map((g, i) => g.Grantee?.ID || g.Grantee?.URI ? g : data.GrantsV2?.[i] || g)
    return grantAcl('huawei', ref, { ...data, Grants: grants || data.GrantsV2 })
  }
  async writeAcl(ref: AclTarget, change: AclChange, current: AclData) {
    const params = change.mode === 'custom' ? {
      Owner: { ID: current.owner },
      ...(change.delivered != null && { Delivered: String(change.delivered) }),
      Grants: change.grants!.map(g => ({
        Grantee: g.kind === 'user' ? { ID: g.id, Type: 'CanonicalUser' } : { URI: g.id, Type: 'Group' },
        Permission: g.permission, ...(g.delivered != null && { Delivered: String(g.delivered) })
      }))
    } : { ACL: change.mode }
    if (ref.scope === 'bucket') await this.run('setBucketAcl', ref.bucket, params)
    else await this.run('setObjectAcl', ref.bucket, { ...params, Key: ref.key, VersionId: current.versionId })
  }
  async sign(Bucket: string, Key: string, Expires: number, domain?: AccessDomain) {
    const client = this.client(Bucket, domain)
    try { return client.createSignedUrlSync({ Method: 'GET', Bucket, Key, Expires }).SignedUrl }
    finally { if (domain) client.close() }
  }
}
