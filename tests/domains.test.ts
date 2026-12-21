import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import { createApp } from '../server/app'
import { S3Store } from '../server/providers/s3'
import { normalizeDomain, normalizedSettings, objectAddress } from '../shared/domains'
import { hasMinio, minio } from './minio'

test('域名校验、去重、格式与路径编码', () => {
  assert.equal(normalizeDomain(' FiLes.Example.com:443/ '), 'https://files.example.com')
  assert.equal(normalizeDomain('http://localhost:9000/'), 'http://localhost:9000')
  assert.equal(normalizeDomain('中文.example.com'), 'https://xn--fiq228c.example.com')
  assert.equal(normalizeDomain('[::1]:9443'), 'https://[::1]:9443')
  for (const value of ['', 'file:///tmp', 'ftp://files.example.org', '//cdn.org', 'javascript:alert(1)', 'https://foo@bar',
    'https://a:b@cdn.org', 'a.b/path', 'a.b/a/..', 'a.b/./', 'a.b\\index', 'a.b?token=secret', 'a.b#x', 'a.b:0',
    'bad..domain', 'a..', 'a.b:', 'a.b:65536', 'x%2fy', 'a.b\ncd']) assert.throws(() => normalizeDomain(value), value)
  const domain = { origin: 'https://files.example.com', pathStyle: false }
  assert.throws(() => normalizedSettings('aws', { domains: [domain, { ...domain, origin: 'FILES.example.com/' }], preferred: '' }), /重复/)
  assert.throws(() => normalizedSettings('huawei', { domains: [{ ...domain, pathStyle: true }], preferred: '' }), /仅支持/)
  assert.throws(() => normalizedSettings('s3', { domains: [domain], preferred: 'other.example.com' }), /选择默认/)
  assert.throws(() => normalizedSettings('local', { domains: [domain], preferred: '' }), /本地/)
  assert.equal(objectAddress(domain, 'foo', "dir/! ('#%+?)"), domain.origin + '/dir/%21%20%28%27%23%25%2B%3F%29')
})

test('隔离 MinIO 经不同 Host 的只读代理验证签名，管理端与对象保持不变', { skip: !hasMinio, timeout: 30000 }, async t => {
  const fixture = await minio({ virtualHost: true })
  t.after(fixture.close)
  const bucket = 'domain-assets'
  const key = 'reports/原文 +#%.txt'
  const data = Buffer.from('签名前后的文件内容必须一致')
  const direct = new S3Store(fixture.config)
  t.after(() => direct.close())
  await direct.createBucket(bucket)
  await direct.createBucket('other-assets')
  await direct.put(bucket, key, Readable.from(data), { size: data.length, contentType: 'text/plain' })
  const before = await direct.head(bucket, key)
  const requests: string[] = []
  const proxy = createServer((req, res) => {
    requests.push(req.method!)
    if (req.method !== 'GET') return res.writeHead(405).end()
    const upstream = request(fixture.config.endpoint, { path: req.url, headers: { host: req.headers.host } }, src => {
      res.writeHead(src.statusCode!, src.headers)
      src.pipe(res)
    })
    upstream.on('error', () => res.writeHead(502).end())
    upstream.end()
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => { proxy.close(); proxy.closeAllConnections() })
  const addr = proxy.address()
  assert.ok(addr && typeof addr !== 'string')
  const preferred = 'http://127.0.0.1:' + addr.port
  const alias = 'http://' + bucket + '.localhost:' + addr.port
  const domains = [{ origin: preferred, pathStyle: true }, { origin: alias, pathStyle: false }]
  const root = await mkdtemp(join(tmpdir(), 'clouddock-domain-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const issued: string[] = []
  let fail = false
  const options = {
    root, samples: resolve('assets/samples'), onObjectLink: (url: string) => issued.push(url),
    vault: {
      seal: async (value: string) => { if (fail) throw new Error(); return Buffer.from(value) },
      open: async (value: Buffer) => value.toString()
    }
  }
  const app = await createApp(options)
  t.after(() => app.close())
  const input = { ...fixture.config, readOnly: true, remembered: true, bucket, prefix: 'reports/' }
  const profile = await app.invoke('save', input)
  const ref = { profileId: profile.id, bucket }
  const item = { ...ref, key }
  const custom = await app.invoke('setDomains', { ...ref, preferred, domains })
  assert.deepEqual(custom, { preferred, domains })
  await assert.rejects(app.invoke('sign', { ...item, seconds: 300, origin: 'https://unlisted.example.com' }), /未配置/)
  await assert.rejects(app.invoke('sign', { ...item, key: 'other.txt', seconds: 300 }), /超出/)
  await assert.rejects(app.invoke('address', { ...item, key: 'reports/' }), /单个文件/)
  await assert.rejects(app.invoke('setDomains', { ...ref, bucket: 'other-assets', preferred, domains }), /超出/)
  await assert.rejects(app.invoke('getAcl', { ...ref, scope: 'bucket' }), /MinIO/)
  const plain = await app.invoke('address', item)
  assert.equal(plain, objectAddress(domains[0], bucket, key))
  assert.equal(await app.invoke('address', { ...item, origin: alias }), objectAddress(domains[1], bucket, key))
  assert.equal(new URL(await app.invoke('address', { ...item, origin: '' })).search, '')
  const link = await app.invoke('sign', { ...item, seconds: 300 })
  assert.equal(new URL(link).origin, preferred)
  assert.equal(issued.length, 4)
  assert.deepEqual(requests, [])
  const result = await fetch(link)
  assert.equal(result.status, 200)
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), data)
  assert.deepEqual(requests, ['GET'])
  // The same server also handles a domain bound directly to a single bucket.
  // Connect to loopback explicitly, with the signed Host and no bucket in the path.
  const virtual = new URL(await app.invoke('sign', { ...item, seconds: 300, origin: alias }))
  assert.equal(virtual.origin, alias)
  assert.equal(decodeURIComponent(virtual.pathname), '/' + key)
  const req = request(preferred, { path: virtual.pathname + virtual.search, headers: { host: virtual.host } })
  req.end()
  const [response] = await once(req, 'response')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(await buffer(response), data)
  const native = await app.invoke('sign', { ...item, seconds: 300, origin: '' })
  assert.equal(new URL(native).origin, input.endpoint)
  assert.deepEqual(Buffer.from(await (await fetch(native)).arrayBuffer()), data)
  assert.equal((await app.invoke('head', item)).etag, before.etag)
  assert.equal((await app.invoke('list', { ...ref, prefix: input.prefix })).objects[0].key, key)
  assert.deepEqual(requests, ['GET', 'GET'])
  const other = await app.invoke('save', { ...fixture.config, bucket: '', name: '另一个连接' })
  assert.equal((await app.invoke('buckets', { profileId: other.id })).find(b => b.name === bucket)?.access, undefined)
  const prefs = await app.invoke('save', { ...input, id: profile.id, keepCredentials: true, name: '重命名', accessKey: '', secretKey: '' })
  assert.deepEqual((await app.invoke('buckets', ref))[0].access, custom)
  assert.equal(prefs.id, profile.id)
  fail = true
  await assert.rejects(app.invoke('setDomains', { ...ref, preferred: '', domains: [] }), /安全保存/)
  assert.deepEqual((await app.invoke('buckets', ref))[0].access, custom)
  fail = false
  const reopened = await createApp(options)
  t.after(() => reopened.close())
  assert.deepEqual((await reopened.invoke('buckets', ref))[0].access, custom)
  assert.equal(await reopened.invoke('address', item), plain)
  await reopened.invoke('setDomains', { ...ref, preferred: '', domains: [] })
  assert.equal(new URL(await reopened.invoke('address', item)).origin, input.endpoint)
  assert.deepEqual(await direct.head(bucket, key), before)
  // A saved pre-upgrade record without accessDomains must still decrypt normally.
  const path = join(root, 'connections.json')
  const records = JSON.parse(await readFile(path, 'utf8'))
  const legacy = JSON.parse(Buffer.from(records[0].sealed, 'base64').toString())
  delete legacy.accessDomains
  records[0].sealed = Buffer.from(JSON.stringify(legacy)).toString('base64')
  await writeFile(path, JSON.stringify(records))
  const upgraded = await createApp(options)
  t.after(() => upgraded.close())
  assert.equal((await upgraded.invoke('buckets', ref))[0].access, undefined)
  assert.equal((await upgraded.invoke('head', item)).etag, before.etag)
})
