import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { providerIds } from '../shared/model'
import { createApp } from '../server/app'
import { objectHeaders } from '../server/providers/headers'
import { aclServer, testBucket, testObject } from './acl-server'

for (const provider of providerIds) {
  test(provider + ' · 只读连接通过 HEAD 查看 HTTP 头和自定义元数据', async t => {
    const api = await aclServer(provider)
    t.after(api.close)
    const root = await mkdtemp(join(tmpdir(), 'clouddock-headers-'))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
    const app = await createApp({ root, samples: resolve('assets/samples') })
    t.after(() => app.close())
    const profile = await app.invoke('save', { ...api.config, readOnly: true })
    const ref = { profileId: profile.id, bucket: testBucket, key: testObject }
    const vendor = provider === 'aliyun' ? 'x-oss-' : provider === 'tencent' ? 'x-cos-' : provider === 'huawei' ? 'x-obs-' : 'x-amz-'
    const standard = {
      'Content-Length': '687246', 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="2026.pdf"',
      'Cache-Control': 'public, max-age=1800', 'Last-Modified': 'Wed, 09 Dec 2026 08:00:00 GMT',
      'Content-Language': 'zh-CN', 'Expires': 'Wed, 09 Dec 2026 08:30:00 GMT', ETag: '"abc-12"',
      [vendor + 'version-id']: 'v1', [vendor + 'storage-class']: 'STANDARD', [vendor + 'server-side-encryption']: 'AES256'
    }
    api.state.headers = {
      ...standard, [vendor + 'meta-project']: 'alpha +%2F', [vendor + 'meta-blank']: '',
      'Set-Cookie': 'private', 'Authorization': 'private', [vendor + 'security-token']: 'private',
      [vendor + 'server-side-encryption-customer-key']: 'private', 'x-internal-debug': 'private'
    }
    const start = api.requests.length
    const file = await app.invoke('head', ref)
    assert.deepEqual(file.headers, standard)
    assert.deepEqual(file.metadata, { project: 'alpha +%2F', blank: '' })
    assert.equal(file.metadataPrefix, vendor + 'meta-')
    assert.equal(file.etag, 'abc-12')
    assert.equal(file.size, 687246)
    assert.equal(JSON.stringify(file).includes('private'), false)
    assert.deepEqual(api.requests.slice(start).filter(r => r.path.endsWith(testObject)).map(r => r.method), ['HEAD'])
    assert.deepEqual(api.writes(), [])
  })
}

test('响应头筛选保留原值和特殊元数据名称，不转发其他响应字段', () => {
  const { headers, metadata } = objectHeaders({
    'cOnTeNt-LeNgTh': '0', 'X-Amz-Checksum-SHA256': 'hi+/=', 'X-COS-hash-crc64ecma': '12',
    'X-Amz-Meta-__proto__': 'safe', 'x-amz-meta-prototype': 'original', 'x-amz-meta-test': ['one', 'two'],
    'x-amz-request-id': 'debug', 'set-cookie': ['token'], 'x-amz-meta-': 'ignore', 'x-test-meta-extra': 'ignore'
  })
  assert.deepEqual(headers, { 'Content-Length': '0', 'x-amz-checksum-sha256': 'hi+/=', 'x-cos-hash-crc64ecma': '12' })
  assert.deepEqual(metadata, { ['__proto__']: 'safe', prototype: 'original', test: 'one, two' })
})

test('代理同时返回原生和 S3 元数据时保留各自的名称和值', () => {
  const raw = { 'x-obs-meta-name': 'obs', 'x-amz-meta-name': 's3', 'x-amz-meta-note': '%2F' }
  const { metadata, metadataPrefix } = objectHeaders(raw)
  assert.equal(metadataPrefix, undefined)
  assert.deepEqual(metadata, raw)
})
