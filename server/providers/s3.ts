import {
  S3Client, ListBucketsCommand, CreateBucketCommand, DeleteBucketCommand,
  ListObjectsV2Command, ListObjectsCommand, HeadObjectCommand, PutObjectCommand,
  GetObjectCommand, DeleteObjectCommand, CopyObjectCommand, UploadPartCommand,
  CreateMultipartUploadCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
  GetBucketAclCommand, PutBucketAclCommand, GetObjectAclCommand, PutObjectAclCommand,
  GetBucketOwnershipControlsCommand, type BucketCannedACL, type ObjectCannedACL, type AccessControlPolicy,
  type BucketLocationConstraint
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { Readable } from 'node:stream'
import { folder, type AccessDomain, type Bucket, type Page } from '../../shared/model'
import { providers } from '../../shared/providers'
import type { AclChange, AclData, AclTarget } from '../../shared/acl'
import { grantAcl, groupUri } from './grants'
import { CloudStore, cleanEtag, isoDate, nextMarker, UserError, InvalidListing, type Store, type Query, type Multipart } from '../store'

export class S3Store extends CloudStore implements Store {
  private clients = new Map<string, S3Client>()
  private client(bucket = '', domain?: AccessDomain) {
    const c = this.config
    const region = this.region(bucket)
    let sdk = domain ? undefined : this.clients.get(region)
    if (!sdk) {
      const aws = c.provider === 'aws'
      const endpoint = domain?.origin || c.endpoint || (aws ? undefined : providers[c.provider].endpoint(region))
      sdk = new S3Client({
        region, endpoint, forcePathStyle: domain?.pathStyle ?? c.pathStyle,
        bucketEndpoint: !!domain && !domain.pathStyle,
        credentials: { accessKeyId: c.accessKey, secretAccessKey: c.secretKey, sessionToken: c.token || undefined },
        maxAttempts: 2, followRegionRedirects: aws && !endpoint,
        requestHandler: new NodeHttpHandler({ connectionTimeout: 6000, socketTimeout: 90000 }),
        // Older S3 gateways do not understand the optional aws-chunked checksum trailer.
        ...(!aws && { requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' })
      })
      if (!domain) this.clients.set(region, sdk)
    }
    return sdk
  }
  close() { for (const client of this.clients.values()) client.destroy() }

  async buckets() {
    const buckets: Bucket[] = []
    let token: string | undefined
    do {
      const result = await this.client().send(new ListBucketsCommand({
        ...(this.config.provider === 'aws' && { MaxBuckets: 1000 }),
        ...(token && { ContinuationToken: token })
      }))
      if (!result.Owner && !Array.isArray(result.Buckets)) throw new InvalidListing()
      for (const b of result.Buckets || []) {
        if (b.Name) buckets.push({ name: b.Name, region: b.BucketRegion || this.config.region, created: isoDate(b.CreationDate) })
      }
      if (token && token === result.ContinuationToken) throw new UserError('存储桶分页标记重复。')
      token = result.ContinuationToken
    } while (token)
    return this.remember(buckets)
  }

  async createBucket(Bucket: string) {
    const { region, provider } = this.config
    const includeRegion = region !== 'us-east-1' && region !== 'auto' && provider !== 'ctyun'
    await this.client().send(new CreateBucketCommand({
      Bucket,
      ...(includeRegion && { CreateBucketConfiguration: { LocationConstraint: region as BucketLocationConstraint } })
    }))
  }

  async deleteBucket(Bucket: string) {
    await this.client(Bucket).send(new DeleteBucketCommand({ Bucket }))
  }
  async list(Bucket: string, q: Query): Promise<Page> {
    const params = { Bucket, Prefix: q.prefix, Delimiter: q.recursive ? undefined : '/', MaxKeys: q.limit }
    const client = this.client(Bucket)
    const result = this.config.listV1
      ? await client.send(new ListObjectsCommand({ ...params, Marker: q.cursor }))
      : await client.send(new ListObjectsV2Command({ ...params, ContinuationToken: q.cursor }))
    if (!result.Name && result.IsTruncated == null && !result.Contents && !result.CommonPrefixes) throw new InvalidListing()
    const objects = [
      ...(result.CommonPrefixes || []).map(x => folder(x.Prefix!)),
      ...(result.Contents || []).map(x => ({
        key: x.Key!, size: Number(x.Size || 0), etag: cleanEtag(x.ETag), modified: isoDate(x.LastModified),
        folder: x.Key!.endsWith('/'), storageClass: x.StorageClass || 'STANDARD'
      }))
    ]
    const marker = 'NextContinuationToken' in result ? result.NextContinuationToken : 'NextMarker' in result ? result.NextMarker : undefined
    return { objects, next: nextMarker(result.IsTruncated, marker, this.config.listV1 ? objects.map(x => x.key).sort().at(-1) : undefined) }
  }
  async head(Bucket: string, Key: string) {
    const x = await this.client(Bucket).send(new HeadObjectCommand({ Bucket, Key }))
    return {
      key: Key, folder: Key.endsWith('/'), size: Number(x.ContentLength || 0), etag: cleanEtag(x.ETag),
      contentType: x.ContentType || 'application/octet-stream', modified: isoDate(x.LastModified),
      storageClass: x.StorageClass || 'STANDARD', metadata: x.Metadata
    }
  }

  async read(Bucket: string, Key: string, end?: number) {
    const data = await this.client(Bucket).send(new GetObjectCommand({
      Bucket, Key, Range: end == null ? undefined : 'bytes=0-' + end
    }))
    if (!(data.Body instanceof Readable)) throw new UserError('服务端未返回有效的文件流。')
    return data.Body
  }
  protected async single(Bucket: string, Key: string, Body: Buffer, ContentType: string) {
    await this.client(Bucket).send(new PutObjectCommand({ Bucket, Key, Body, ContentType }))
  }
  protected async multipart(Bucket: string, Key: string, ContentType: string): Promise<Multipart> {
    const client = this.client(Bucket)
    const { UploadId } = await client.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }))
    if (!UploadId) throw new UserError('无法初始化分片上传。')
    const base = { Bucket, Key, UploadId }
    return {
      upload: async (PartNumber, Body) => (await client.send(new UploadPartCommand({ ...base, PartNumber, Body }))).ETag!,
      async complete(parts) {
        await client.send(new CompleteMultipartUploadCommand({
          ...base, MultipartUpload: { Parts: parts.map(p => ({ ETag: p.etag, PartNumber: p.partNumber })) }
        }))
      },
      async abort() { await client.send(new AbortMultipartUploadCommand(base)) }
    }
  }
  async copy(Bucket: string, from: string, Key: string) {
    const CopySource = Bucket + '/' + from.split('/').map(encodeURIComponent).join('/')
    await this.client(Bucket).send(new CopyObjectCommand({ Bucket, Key, CopySource }))
  }
  async remove(Bucket: string, Key: string) {
    await this.client(Bucket).send(new DeleteObjectCommand({ Bucket, Key }))
  }
  async readAcl(ref: AclTarget): Promise<AclData> {
    const Bucket = ref.bucket
    const sdk = this.client(Bucket)
    const result = ref.scope === 'bucket' ? await sdk.send(new GetBucketAclCommand({ Bucket }))
      : await sdk.send(new GetObjectAclCommand({ Bucket, Key: ref.key }))
    const acl = grantAcl(this.config.provider, ref, result)
    if (this.config.provider === 'aws') {
      // ACLs can be readable but disabled under BucketOwnerEnforced. Ownership
      // controls require separate permission, so failure to read them is inconclusive.
      const controls = await sdk.send(new GetBucketOwnershipControlsCommand({ Bucket })).catch(() => undefined)
      if (controls?.OwnershipControls?.Rules?.some(r => r.ObjectOwnership === 'BucketOwnerEnforced')) {
        acl.locked = '此桶启用了 Bucket owner enforced。ACL 已禁用，访问权限由策略控制。'
      }
    }
    return acl
  }
  async writeAcl(ref: AclTarget, change: AclChange, current: AclData) {
    const Bucket = ref.bucket
    const sdk = this.client(Bucket)
    const policy: AccessControlPolicy | undefined = change.mode === 'custom' ? {
      Owner: { ID: current.owner },
      Grants: change.grants!.map(g => ({
        Grantee: g.kind === 'user' ? { Type: 'CanonicalUser', ID: g.id }
          : { Type: 'Group', URI: groupUri(this.config.provider, g.id) },
        Permission: g.permission
      }))
    } : undefined
    if (ref.scope === 'bucket') {
      await sdk.send(new PutBucketAclCommand({
        Bucket, ...(policy ? { AccessControlPolicy: policy } : { ACL: change.mode as BucketCannedACL })
      }))
    } else {
      await sdk.send(new PutObjectAclCommand({
        Bucket, Key: ref.key, ...(policy ? { AccessControlPolicy: policy } : { ACL: change.mode as ObjectCannedACL })
      }))
    }
  }
  async sign(bucket: string, Key: string, expiresIn: number, domain?: AccessDomain) {
    const client = this.client(bucket, domain)
    // In SDK v3 bucketEndpoint expects the complete bucket URL as the Bucket
    // argument. This signs the final Host and path, without rewriting the result.
    const Bucket = domain && !domain.pathStyle ? domain.origin : bucket
    try { return await getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn }) }
    finally { if (domain) client.destroy() }
  }
}
