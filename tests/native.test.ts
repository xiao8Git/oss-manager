import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { draft, isS3 } from '../shared/providers'
import { providerIds } from '../shared/model'
import { AliyunStore } from '../server/providers/aliyun'
import { TencentStore } from '../server/providers/tencent'
import { HuaweiStore } from '../server/providers/huawei'
import { S3Store } from '../server/providers/s3'
import { MB, type Store } from '../server/store'

const bucket = 'test-1250000000'
const key = '目录/中文 +.txt'
const data = Buffer.from('CloudDock 本地协议测试')
const config = { name: '测试', accessKey: 'testaccesskey123', secretKey: 'dummysecretkey' }
const date = '2026-10-09T10:10:10.000Z'
const buckets = '<ListAllMyBucketsResult><Owner><ID>123</ID><DisplayName>demo</DisplayName></Owner><Buckets><Bucket><Name>' + bucket +
  '</Name><CreationDate>' + date + '</CreationDate><Location>ap-guangzhou</Location></Bucket></Buckets></ListAllMyBucketsResult>'
const list = ['<ListBucketResult><Name>', bucket, '</Name><Prefix>目录/</Prefix><IsTruncated>true</IsTruncated><Contents>',
  '<Key>', key, '</Key><LastModified>', date, '</LastModified><ETag>"abc"</ETag><Size>', data.length,
  '</Size><StorageClass>STANDARD</StorageClass></Contents><CommonPrefixes><Prefix>目录/文件夹/</Prefix></CommonPrefixes>',
  '<KeyCount>2</KeyCount><NextMarker>more</NextMarker><NextContinuationToken>more</NextContinuationToken></ListBucketResult>'].join('')

for (const provider of ['aliyun', 'tencent', 'huawei'] as const) {
  test(provider + ' · 通过本机 HTTP 服务核对 SDK 列表、读写、分片、复制、签名、拒绝访问', { timeout: 28000 }, async t => {
    const requests: { path: string; verb: string; auth: string; size: number }[] = []
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://127.0.0.1')
      const body = await buffer(req)
      const verb = req.method!
      const name = decodeURIComponent(url.pathname)
      const q = url.searchParams
      requests.push({ path: name, verb, auth: req.headers.authorization || '', size: body.length })
      res.setHeader('Content-Type', 'application/xml')
      res.setHeader('ETag', '"abc"')
      res.setHeader('x-obs-api', '3.0')
      if (q.get('prefix') === 'denied/') return res.writeHead(403).end('<Error><Code>AccessDenied</Code><Message>Denied</Message></Error>')
      if (verb === 'GET' && q.has('prefix')) return res.end(list)
      if (verb === 'GET' && provider === 'tencent' && !name.endsWith('.txt')) {
        const xml = q.get('marker') === '101' ? buckets.replace(bucket, 'next-1250000000') :
          buckets.replace('</Buckets>', '</Buckets><IsTruncated>true</IsTruncated><NextMarker>101</NextMarker>')
        return res.end(xml)
      }
      if (verb === 'GET' && !name.endsWith('.txt')) return res.end(buckets)
      if (verb === 'HEAD' || verb === 'GET') {
        res.setHeader('Content-Type', 'text/plain')
        res.setHeader('Content-Length', data.length)
        res.setHeader('Last-Modified', new Date(date).toUTCString())
        return res.end(verb === 'HEAD' ? undefined : data)
      }
      if (verb === 'DELETE') return res.writeHead(204).end()
      if (verb === 'POST' && q.has('uploads')) return res.end('<InitiateMultipartUploadResult><Bucket>' + bucket + '</Bucket><Key>' + key +
        '</Key><UploadId>abc123</UploadId></InitiateMultipartUploadResult>')
      if (verb === 'POST' && q.has('uploadId')) return res.end('<CompleteMultipartUploadResult><Key>' + key + '</Key><ETag>"abc"</ETag></CompleteMultipartUploadResult>')
      if (Object.keys(req.headers).some(h => h.endsWith('copy-source'))) return res.end('<CopyObjectResult><ETag>"abc"</ETag><LastModified>' + date + '</LastModified></CopyObjectResult>')
      res.end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    const endpoint = 'http://127.0.0.1:' + address.port
    t.after(() => { server.close(); server.closeAllConnections() })
    const c = { ...draft(provider), ...config, endpoint, cname: provider !== 'huawei', pathStyle: provider === 'huawei' }
    const Provider = { aliyun: AliyunStore, tencent: TencentStore, huawei: HuaweiStore }[provider]
    const store: Store = new Provider(c)
    t.after(() => { store.close?.() })
    const result = await store.buckets()
    assert.equal(result[0].name, bucket)
    if (provider === 'tencent') assert.equal(result[1].name, 'next-1250000000')
    const page = await store.list(bucket, { prefix: '目录/', limit: 10, recursive: false })
    assert.equal(page.next, 'more')
    assert.deepEqual(page.objects.map(x => x.key), ['目录/文件夹/', key])
    assert.equal(page.objects[1].size, data.length)
    const info = await store.head(bucket, key)
    assert.equal(info.size, data.length)
    assert.equal(info.etag, 'abc')
    assert.equal(info.contentType, 'text/plain')
    const signed = new URL(await store.sign(bucket, key, 300))
    assert.equal(signed.origin, endpoint)
    assert.ok(signed.search.length > 20)
    assert.ok((await buffer(await store.read(bucket, key))).equals(data))
    await store.put(bucket, key, Readable.from(data), { size: data.length, contentType: 'text/plain' })
    await store.copy(bucket, key, 'copy.txt')
    await store.remove(bucket, key)
    const large = Buffer.alloc(8 * MB + 12345, 17)
    await store.put(bucket, key, Readable.from(large), { size: large.length, contentType: 'text/plain' })
    assert.ok(requests.some(r => r.size === data.length && r.path.endsWith(key) && r.verb === 'PUT'))
    assert.ok(requests.some(r => r.size === 8 * MB))
    assert.ok(requests.some(r => r.size === 12345))
    assert.ok(requests.some(r => r.verb === 'DELETE' && r.path.endsWith(key)))
    assert.ok(requests.some(r => r.auth.length > 24))
    await assert.rejects(store.list(bucket, { prefix: 'denied/', limit: 1, recursive: false }))
  })
}

test('腾讯云自定义 Endpoint 保留完整 APPID', async () => {
  const store = new TencentStore({ ...draft('tencent'), ...config, endpoint: 'https://cos.example.com' })
  assert.equal(new URL(await store.sign(bucket, key, 600)).host, bucket + '.cos.example.com')
})

test('连接探测拒绝返回网页的控制台地址，同时允许真正的空桶和空目录', async t => {
  let result = ''
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', result.startsWith('<html>') ? 'text/html; charset=utf-8' : 'application/xml')
    res.setHeader('x-obs-api', '3.0')
    res.end(result)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const endpoint = 'http://127.0.0.1:' + addr.port
  const query = { prefix: '', limit: 1, recursive: false }
  for (const provider of ['aliyun', 'tencent', 'huawei', 'minio'] as const) {
    const Provider = { aliyun: AliyunStore, tencent: TencentStore, huawei: HuaweiStore, minio: S3Store }[provider]
    const cname = provider === 'aliyun' || provider === 'tencent'
    const store: Store = new Provider({ ...draft(provider), ...config, endpoint, cname, pathStyle: !cname })
    try {
      result = '<html><body>Admin dashboard</body></html>'
      await assert.rejects(store.buckets(), /未返回有效|没有返回有效/, provider)
      await assert.rejects(store.list(bucket, query), /没有返回有效/, provider)
      result = '<ListAllMyBucketsResult><Owner><ID>abc</ID><DisplayName>Demo</DisplayName></Owner><Buckets/></ListAllMyBucketsResult>'
      assert.equal((await store.buckets()).length, 0, provider)
      result = '<ListBucketResult><Name>' + bucket + '</Name><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>'
      const files = await store.list(bucket, query)
      assert.deepEqual(files.objects, [], provider)
      assert.equal(files.next, undefined)
    } finally { store.close?.() }
  }
})

test('全部服务的默认与自定义域名签名保留桶名、对象路径、端口和临时令牌', async () => {
  const key = '目录/文件 #1+%?!.png'
  const token = 'test-token+abc/123=='
  const domains = {
    aliyun: bucket + '.oss-cn-hangzhou.aliyuncs.com',
    tencent: bucket + '.cos.ap-guangzhou.myqcloud.com',
    huawei: bucket + '.obs.cn-north-4.myhuaweicloud.com',
    jdcloud: bucket + '.s3.cn-north-1.jdcloud-oss.com',
    ctyun: bucket + '.oos-cn.ctyunapi.cn',
    aws: bucket + '.s3.us-east-1.amazonaws.com',
    minio: '127.0.0.1:9000',
    s3: 'storage.example.org'
  }
  for (const provider of providerIds) {
    const c = { ...draft(provider), ...config, token, endpoint: provider === 's3' ? 'https://storage.example.org' : '' }
    const providerClass = { aliyun: AliyunStore, tencent: TencentStore, huawei: HuaweiStore,
      jdcloud: S3Store, ctyun: S3Store, aws: S3Store, minio: S3Store, s3: S3Store }[provider]
    const store: Store = new providerClass(c)
    try {
      for (const origin of ['https://files.example.com', 'http://files.example.com:8080']) {
        const custom = new URL(await store.sign(bucket, key, 300, { origin, pathStyle: false }))
        assert.equal(custom.origin, origin, provider)
        assert.equal(decodeURIComponent(custom.pathname), '/' + key, provider)
        assert.ok([...custom.searchParams.values()].includes(token), provider)
        assert.ok([...custom.searchParams.keys()].some(k => /signature/i.test(k)), provider)
        assert.ok(!custom.href.includes(config.secretKey))
        if (isS3(provider)) {
          const path = new URL(await store.sign(bucket, key, 300, { origin, pathStyle: true }))
          assert.equal(path.origin, origin, provider)
          assert.equal(decodeURIComponent(path.pathname), '/' + bucket + '/' + key, provider)
          assert.equal(path.searchParams.get('X-Amz-Expires'), '300')
          assert.match(path.searchParams.get('X-Amz-SignedHeaders')!, /host/)
        }
      }
      const signed = new URL(await store.sign(bucket, key, 3600))
      assert.equal(signed.host, domains[provider], provider)
      assert.equal(decodeURIComponent(signed.pathname), '/' + (c.pathStyle ? bucket + '/' : '') + key, provider)
      assert.ok([...signed.searchParams.values()].includes(token), provider)
      assert.ok(!signed.href.includes(config.secretKey))
    } finally { store.close?.() }
  }
})
