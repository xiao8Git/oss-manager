import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { S3Store } from '../server/providers/s3'
import { hasMinio, minio } from './minio'

test('MinIO · 建桶、列桶、分片、翻页、范围下载、临时链接、复制、删除', { skip: !hasMinio }, async t => {
  const fixture = await minio()
  const store = new S3Store(fixture.config)
  t.after(async () => { store.close(); await fixture.close() })
  const bucket = 'assets-test'
  await store.createBucket(bucket)
  assert.deepEqual((await store.buckets()).map(b => b.name), [bucket])
  const key = '素材/天气 ☀ 10%#1+.bin'
  const data = randomBytes(8 * 1024 * 1024 + 15678)
  const progress: number[] = []
  await store.put(bucket, key, Readable.from(data), {
    size: data.length, contentType: 'application/octet-stream', onProgress: n => progress.push(n)
  })
  assert.equal(progress.length, 2)
  const info = await store.head(bucket, key)
  assert.equal(info.size, data.length)
  assert.equal(info.headers['Content-Length'], String(data.length))
  assert.equal(info.headers['Content-Type'], 'application/octet-stream')
  assert.equal(info.headers.ETag, '"' + info.etag + '"')
  assert.ok((await buffer(await store.read(bucket, key))).equals(data))
  assert.ok((await buffer(await store.read(bucket, key, 42))).equals(data.subarray(0, 43)))
  const url = await store.sign(bucket, key, 60)
  assert.ok(Buffer.from(await (await fetch(url)).arrayBuffer()).equals(data))
  await store.copy(bucket, key, 'copy.bin')
  const query = { prefix: '', recursive: false, limit: 1 }
  for (const provider of ['s3', 'aws', 'ctyun', 'jdcloud', 'minio'] as const) {
    const client = new S3Store({ ...fixture.config, provider, listV1: ['jdcloud', 'ctyun'].includes(provider) })
    t.after(() => client.close())
    const page = await client.list(bucket, query)
    assert.equal(page.objects.length, 1)
    assert.ok(page.next)
    assert.equal((await client.list(bucket, { ...query, cursor: page.next })).objects[0].key, '素材/')
    assert.deepEqual((await client.list(bucket, { ...query, recursive: true, limit: 5 })).objects.map(o => o.key), ['copy.bin', key])
  }
  await assert.rejects(store.deleteBucket(bucket))
  for (const k of [key, 'copy.bin']) await store.remove(bucket, k)
  await store.deleteBucket(bucket)
  assert.equal((await store.buckets()).length, 0)
})
