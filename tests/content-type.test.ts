import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { CreateBucketCommand, GetObjectCommand, GetObjectTaggingCommand, PutBucketVersioningCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createApp } from '../server/app'
import { providerIds, type Provider } from '../shared/model'
import { validContentType } from '../shared/content-type'
import { aclServer, testBucket, testObject } from './acl-server'
import { hasMinio, minio } from './minio'

const mime = 'application/pdf'

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'clouddock-types-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const app = await createApp({ root, samples: resolve('assets/samples') })
  t.after(() => app.close())
  return { root, app }
}

async function setup(t: TestContext, provider: Provider = 's3', readOnly = false) {
  const api = await aclServer(provider)
  t.after(api.close)
  const { app } = await workspace(t)
  const prefix = provider === 'aliyun' ? 'x-oss-' : provider === 'tencent' ? 'x-cos-' : 'x-amz-'
  api.state.enableTypes = true
  api.state.object = 'public-read'
  api.state.headers = {
    ETag: '"fixed"', 'Content-Type': 'application/octet-stream', 'Content-Length': '687246',
    'Last-Modified': 'Wed, 09 Dec 2026 08:00:00 GMT', 'Cache-Control': 'private, max-age=60',
    'Content-Disposition': 'inline; filename="annual+%2F.pdf"', 'Content-Language': 'zh-CN',
    'Content-Encoding': 'gzip', Expires: 'Thu, 10 Dec 2026 08:00:00 GMT',
    [prefix + 'storage-class']: provider === 'aliyun' ? 'IA' : 'STANDARD_IA',
    [prefix + 'meta-unit']: 'finance +%2F#', [prefix + 'meta-empty']: '',
    [prefix + 'version-id']: 'ver-1', [prefix + 'server-side-encryption']: 'AES256',
    ...(provider === 'ctyun' && { 'x-ctyun-data-location': 'test-location' }),
    'Set-Cookie': 'not-for-copy', 'x-internal-debug': 'not-for-copy'
  }
  const profile = await app.invoke('save', { ...api.config, readOnly })
  const ref = { profileId: profile.id, bucket: testBucket, key: testObject }
  const original = await app.invoke('head', ref)
  const edit = { ...ref, contentType: mime, revision: original.revision, confirmed: true as const }
  return { ...api, app, prefix, original, ref, edit }
}

for (const provider of providerIds) {
  test(provider + ' · 原位修改内容类型只发一次无正文请求，保留其他元数据和 ACL', async t => {
    const { app, prefix, original, edit, updates, writes, requests, state } = await setup(t, provider)
    assert.equal(original.contentTypeLocked, undefined)
    assert.equal(original.suggestedType, mime)
    const result = await app.invoke('setContentType', edit)
    assert.equal(result.warning, undefined)
    assert.equal(result.file?.contentType, mime)
    assert.equal(result.file?.headers?.['Content-Type'], mime)
    assert.notEqual(result.file?.revision, original.revision)
    assert.deepEqual(result.file?.metadata, original.metadata)
    assert.equal(writes().length, 1)
    const change = writes()[0]
    assert.equal(change.method, 'PUT')
    assert.equal(change.body, '')
    assert.ok(change.path.endsWith('/' + testObject))
    assert.equal(requests.filter(r => r.method === 'GET' && r.path.endsWith(testObject) && !r.acl).length, 0)
    const update = updates[0]
    assert.ok(update.signed)
    const h = update.headers
    assert.equal(h['content-type'], mime)
    assert.equal(h[prefix + 'meta-unit'], 'finance +%2F#')
    assert.equal(h[prefix + 'meta-empty'], '')
    assert.ok(!JSON.stringify(h).includes('not-for-copy'))
    assert.ok(!h['content-length'] || h['content-length'] === '0')
    if (provider === 'huawei') {
      assert.ok(update.metadata)
      assert.equal(update.version, 'ver-1')
      assert.equal(h[prefix + 'metadata-directive'], 'REPLACE_NEW')
      assert.equal(h['if-match'], '"fixed"')
      assert.equal(h[prefix + 'copy-source'], undefined)
    } else {
      const source = decodeURIComponent(String(h[prefix + 'copy-source']))
      assert.ok(source.endsWith('/' + testObject))
      assert.ok(source.includes(testBucket))
      assert.equal(h[prefix + 'copy-source-if-match'], '"fixed"')
      assert.deepEqual(Object.keys(h).filter(k => k.startsWith(prefix + 'copy-source-')), [prefix + 'copy-source-if-match'])
      assert.equal(h[prefix + 'metadata-directive'], provider === 'tencent' ? 'Replaced' : 'REPLACE')
      for (const key of ['Cache-Control', 'Content-Disposition', 'Content-Encoding', 'Content-Language', 'Expires',
        prefix + 'storage-class', prefix + 'server-side-encryption']) {
        assert.equal(h[key.toLowerCase()], state.headers[key], key)
      }
      assert.equal(h[prefix + (provider === 'aliyun' ? 'object-acl' : 'acl')], provider === 'minio' ? undefined : 'public-read')
      if (provider === 'ctyun') assert.equal(h['x-ctyun-data-location'], 'test-location')
    }
    if (provider === 'minio' || provider === 'huawei') assert.ok(!requests.some(r => r.acl))
    await assert.rejects(app.invoke('setContentType', edit), /已变化/)
    assert.equal(writes().length, 1)
  })
}

test('修改类型 · 拒绝只读连接、范围外对象、未确认的修改和伪造的其他字段', async t => {
  const { app, config, original, ref, edit, requests, writes } = await setup(t, 's3', true)
  assert.match(original.contentTypeLocked!, /只读/)
  const initial = requests.length
  await assert.rejects(app.invoke('setContentType', edit), /只读/)
  await assert.rejects(app.invoke('setContentType', { ...edit, confirmed: false }), /确认/)
  await assert.rejects(app.invoke('setContentType', { ...edit, revision: '' }), /版本/)
  await assert.rejects(app.invoke('setContentType', { ...edit, contentType: 'a/b\r\nx-amz-acl: public-read' }), /有效的内容类型/)
  await assert.rejects(app.invoke('setContentType', { ...edit, headers: { ACL: 'private' } }), /参数无效/)
  assert.equal(requests.length, initial)
  await app.invoke('save', { ...config, id: ref.profileId, prefix: 'allowed/' })
  await assert.rejects(app.invoke('setContentType', edit), /超出/)
  await assert.rejects(app.invoke('setContentType', { ...edit, bucket: 'another-bucket' }), /超出/)
  assert.equal(writes().length, 0)
})

test('修改类型 · 同值不写，元数据、版本、会话变化或原 ACL 无法读取时停止', async t => {
  const { app, state, config, edit, ref, writes } = await setup(t)
  const same = await app.invoke('setContentType', { ...edit, contentType: 'application/octet-stream' })
  assert.equal(same.file?.revision, edit.revision)
  state.deny = 403
  await assert.rejects(app.invoke('setContentType', edit), /无法读取原对象 ACL/)
  state.deny = 0
  for (const field of ['x-amz-meta-unit', 'Cache-Control', 'x-amz-version-id', 'ETag']) {
    const previous = state.headers[field]
    state.headers[field] = 'changed'
    await assert.rejects(app.invoke('setContentType', edit), /已变化/)
    state.headers[field] = previous
  }
  await app.invoke('save', { ...config, id: ref.profileId })
  await assert.rejects(app.invoke('setContentType', edit), /已变化/)
  assert.equal(writes().length, 0)
})

test('修改类型 · 无法保留的加密、对象锁、不完整的自定义字段和超大对象不可复制', async t => {
  const { app, state, edit, ref, writes } = await setup(t)
  const original = state.headers
  for (const [header, value, why] of [
    ['x-amz-server-side-encryption', 'aws:kms', /加密/],
    ['x-amz-server-side-encryption-customer-algorithm', 'AES256', /加密/],
    ['x-amz-object-lock-retain-until-date', '2029-12-01T00:00:00Z', /保留策略/],
    ['x-amz-missing-meta', '1', /全部自定义元数据/],
    ['x-oss-meta-unit', 'also present', /前缀/],
    ['Content-Length', String(5 * 1024 ** 3 + 1), /5 GB/],
    ['ETag', '*', /ETag/]
  ] as const) {
    state.headers = { ...original, [header]: value }
    const file = await app.invoke('head', ref)
    assert.match(file.contentTypeLocked!, why)
    await assert.rejects(app.invoke('setContentType', { ...edit, revision: file.revision }), why)
  }
  assert.equal(writes().length, 0)
})

test('修改类型 · 同桶 OSS 可保留大对象属性，拒绝将追加类型转换为普通文件', async t => {
  const { app, state, ref, edit, writes } = await setup(t, 'aliyun')
  state.headers['Content-Length'] = String(6 * 1024 ** 3)
  state.headers['x-oss-object-type'] = 'Multipart'
  const file = await app.invoke('head', ref)
  assert.equal(file.contentTypeLocked, undefined)
  const result = await app.invoke('setContentType', { ...edit, revision: file.revision })
  assert.equal(result.warning, undefined)
  assert.equal(result.file?.size, 6 * 1024 ** 3)
  state.headers['x-oss-object-type'] = 'Appendable'
  const appendable = await app.invoke('head', ref)
  assert.match(appendable.contentTypeLocked!, /对象类型/)
  assert.equal(writes().length, 1)
})

test('修改类型 · AWS 禁用 ACL 时不发送 ACL 头，自定义 ACL 使用原有授权', async t => {
  const { app, state, owner, ref, edit, updates, writes } = await setup(t, 'aws')
  state.object = 'private'
  state.disabled = true
  const result = await app.invoke('setContentType', edit)
  assert.equal(result.warning, undefined)
  assert.equal(updates[0].headers['x-amz-acl'], undefined)
  state.disabled = false
  const reader = 'b'.repeat(64)
  const grant = (id: string, perm: string) => '<Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xsi:type="CanonicalUser"><ID>' + id + '</ID></Grantee><Permission>' + perm + '</Permission></Grant>'
  state.object = '<AccessControlPolicy><Owner><ID>' + owner + '</ID></Owner><AccessControlList>' +
    grant(owner, 'FULL_CONTROL') + grant(reader, 'READ') + '</AccessControlList></AccessControlPolicy>'
  const next = { ...edit, contentType: 'text/plain', revision: result.file?.revision }
  const done = await app.invoke('setContentType', next)
  assert.equal(done.warning, undefined)
  assert.equal(updates[1].headers['x-amz-grant-read'], 'id="' + reader + '"')
  assert.equal(updates[1].headers['x-amz-grant-full-control'], 'id="' + owner + '"')
  assert.equal(updates[1].headers['x-amz-acl'], undefined)
  state.object = state.object.replace(reader, 'unrecognized')
  const current = await app.invoke('head', ref)
  await assert.rejects(app.invoke('setContentType', { ...edit, revision: current.revision }), /无法保留自定义 ACL/)
  assert.equal(writes().length, 2)
})

test('修改类型 · 412 冲突、请求失败或返回 200 错误文档均不自动重发', async t => {
  for (const provider of ['s3', 'tencent', 'aliyun', 'huawei'] as const) {
    const { app, state, edit, writes } = await setup(t, provider)
    state.copyStatus = 412
    await assert.rejects(app.invoke('setContentType', edit), /已变化/, provider)
    assert.equal(writes().length, 1, provider)
    state.copyStatus = 503
    assert.match((await app.invoke('setContentType', edit)).warning!, /无法确认/, provider)
    assert.equal(writes().length, 2, provider)
    if (provider === 'huawei') continue
    state.copyStatus = 200
    state.copyError = true
    assert.match((await app.invoke('setContentType', edit)).warning!, /无法确认/, provider)
    assert.equal(writes().length, 3, provider)
  }
})

test('修改类型 · 写后核对自定义元数据和 ACL，不能回读时提示核实，禁止重复写入', async t => {
  const { app, state, edit, writes } = await setup(t)
  state.afterCopy = () => { state.headers['x-amz-meta-unit'] = 'unexpected' }
  const first = await app.invoke('setContentType', edit)
  assert.match(first.warning!, /其他元数据/)
  state.afterCopy = () => { state.object = 'private' }
  const second = await app.invoke('setContentType', { ...edit, contentType: 'text/plain', revision: first.file?.revision })
  assert.match(second.warning!, /对象权限/)
  state.failVerification = true
  const third = await app.invoke('setContentType', { ...edit, revision: second.file?.revision })
  assert.match(third.warning!, /无法重新读取/)
  assert.equal(writes().length, 3)
})

test('MinIO · 版本桶原位更新，逐字节核对内容、元数据、缓存和标签，旧版本不变', { skip: !hasMinio }, async t => {
  const fixture = await minio()
  t.after(fixture.close)
  const { config } = fixture
  const sdk = new S3Client({
    region: config.region, endpoint: config.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey }
  })
  t.after(() => sdk.destroy())
  const Bucket = 'content-type-test'
  const Key = 'assets/年度 报表+%2F#.json'
  await sdk.send(new CreateBucketCommand({ Bucket }))
  await sdk.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
  const body = Buffer.from('{"type":"数据不变","id":42}\n')
  const saved = await sdk.send(new PutObjectCommand({
    Bucket, Key, Body: body, ContentType: 'application/octet-stream', ContentDisposition: 'inline; filename="sample.json"',
    ContentLanguage: 'zh-CN', CacheControl: 'max-age=3600', Tagging: 'project=demo', Metadata: { unit: 'dept +%2F' }
  }))
  const { app } = await workspace(t)
  const profile = await app.invoke('save', { ...config, bucket: Bucket, prefix: 'assets/' })
  const ref = { profileId: profile.id, bucket: Bucket, key: Key }
  const info = await app.invoke('head', ref)
  const contentType = 'application/json; charset=utf-8'
  const out = await app.invoke('setContentType', { ...ref, contentType, confirmed: true, revision: info.revision })
  assert.equal(out.warning, undefined)
  assert.equal(out.file?.contentType, contentType)
  const original = await sdk.send(new GetObjectCommand({ Bucket, Key, VersionId: saved.VersionId }))
  const current = await sdk.send(new GetObjectCommand({ Bucket, Key }))
  assert.ok(saved.VersionId)
  assert.notEqual(current.VersionId, saved.VersionId)
  assert.equal(original.ContentType, 'application/octet-stream')
  assert.equal(current.ContentType, contentType)
  assert.deepEqual(Buffer.from(await original.Body!.transformToByteArray()), body)
  assert.deepEqual(Buffer.from(await current.Body!.transformToByteArray()), body)
  assert.equal(current.CacheControl, original.CacheControl)
  assert.equal(current.ContentDisposition, original.ContentDisposition)
  assert.equal(current.ContentLanguage, original.ContentLanguage)
  assert.deepEqual(current.Metadata, original.Metadata)
  assert.deepEqual((await sdk.send(new GetObjectTaggingCommand({ Bucket, Key }))).TagSet, [{ Key: 'project', Value: 'demo' }])
})

test('本地对象 · 仅更新类型，沿用原始数据文件，拒绝目录和过期确认', async t => {
  const { root, app } = await workspace(t)
  const ref = { profileId: 'local', bucket: 'design-assets', key: 'README.md' }
  const object = async () => JSON.parse(await readFile(join(root, 'objects', 'objects.json'), 'utf8'))[0].items.find((i: { key: string }) => i.key === ref.key)
  const first = await object()
  const contents = () => readFile(join(root, 'objects', first.blob + '.bin'))
  const bytes = await contents()
  const info = await app.invoke('head', ref)
  const edit = { ...ref, revision: info.revision, contentType: 'text/plain; charset=utf-8', confirmed: true as const }
  await assert.rejects(app.invoke('setContentType', { ...edit, key: '品牌资源/' }), /路径/)
  const result = await app.invoke('setContentType', edit)
  assert.equal(result.file?.contentType, edit.contentType)
  assert.equal(result.file?.etag, info.etag)
  assert.equal((await object()).blob, first.blob)
  assert.deepEqual(await contents(), bytes)
  await assert.rejects(app.invoke('setContentType', edit), /已变化/)
})

test('MIME · 支持字符集、复合子类型和带引号的参数，拒绝通配、坏参数和换行注入', () => {
  for (const value of ['text/plain; charset=utf-8', 'application/vnd.test+json', 'image/svg+xml',
    'multipart/mixed; boundary="abc;xyz"', 'TEXT/PLAIN;charset=UTF-8']) assert.ok(validContentType(value), value)
  for (const value of ['', 'png', 'text/*', 'image/png; charset=', 'text/plain; x=a; X=b',
    'application/json\r\nx-amz-acl: public-read', 'text/plain\0', 'text/html\n', 'text/文件', 'text/' + 'x'.repeat(600)])
    assert.ok(!validContentType(value), value)
})
