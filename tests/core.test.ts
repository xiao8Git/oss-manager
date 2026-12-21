import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { fromBuffer } from 'yauzl'
import { createApp, type Application } from '../server/app'
import { listen } from '../server/http'
import { CloudStore, MB, type Multipart, type Part } from '../server/store'
import { safeFileName } from '../server/transfers'
import { LocalStore } from '../server/providers/local'
import { draft } from '../shared/providers'
import { minio, hasMinio } from './minio'

const rootPlace = { profileId: 'local', bucket: 'design-assets', prefix: '' }
const samples = resolve('assets/samples')
async function temp(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'clouddock-test-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  return root
}
async function instance(t: TestContext, choose?: (path: string) => Promise<string | undefined>) {
  const root = await temp(t)
  const app = await createApp({ root, samples, choose })
  t.after(() => app.close())
  return { app, root }
}
async function put(app: Application, key: string, text: string, overwrite = false) {
  const id = randomUUID()
  const data = Buffer.from(text)
  await app.transfers.upload({ ...rootPlace, key, id, size: data.length, contentType: 'text/plain', overwrite }, Readable.from(data))
}
async function readZip(data: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((done, fail) => {
    fromBuffer(data, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return fail(err)
      const output = new Map<string, Buffer>()
      zip.on('entry', entry => {
        zip.openReadStream(entry, async (err, stream) => {
          if (err || !stream) return fail(err)
          try { output.set(entry.fileName, await buffer(stream)); zip.readEntry() }
          catch (e) { fail(e) }
        })
      })
      zip.on('error', fail)
      zip.on('end', () => done(output))
      zip.readEntry()
    })
  })
}

test('目录递归复制、同名保护、移动失败保留源和已有目标、变更后拒绝删除', async t => {
  const { app } = await instance(t)
  await app.invoke('mkdir', { ...rootPlace, key: 'src/' })
  await put(app, 'src/a.txt', 'one')
  await put(app, 'src/图标/b.txt', 'two')
  const selection = { ...rootPlace, keys: ['src/', 'src/a.txt'] }
  const plan = await app.invoke('plan', selection)
  assert.equal(plan.count, 3)
  assert.equal(plan.bytes, 6)
  await assert.rejects(put(app, 'src/a.txt', 'new'), /同名/)
  await assert.rejects(app.invoke('relocate', { ...selection, fromPrefix: '', move: true, dest: { ...rootPlace, prefix: 'src/child/' } }), /自身/)
  await put(app, 'dst/src/a.txt', 'do not overwrite')
  const result = await app.invoke('relocate', { ...selection, fromPrefix: '', move: true, dest: { ...rootPlace, prefix: 'dst/' } })
  assert.ok(result.failed.length)
  assert.equal((await app.invoke('plan', selection)).count, 3)
  assert.equal((await app.invoke('preview', { ...rootPlace, key: 'dst/src/a.txt' })).content, 'do not overwrite')
  await put(app, 'src/a.txt', 'TWO', true)
  await assert.rejects(app.invoke('remove', { ...selection, revision: plan.revision }), /变化/)
  const latest = await app.invoke('plan', selection)
  const removed = await app.invoke('remove', { ...selection, revision: latest.revision })
  assert.equal(removed.count, 3)
  assert.deepEqual(removed.failed, [])
  assert.equal((await app.invoke('preview', { ...rootPlace, key: 'dst/src/图标/b.txt' })).content, 'two')
})

test('移动跨桶目录时停止后续操作，保留源目录和已经复制的目标', async t => {
  const { app } = await instance(t)
  await put(app, 'set/1.txt', 'a')
  await put(app, 'set/2.txt', 'b')
  const id = randomUUID()
  const selected = { ...rootPlace, keys: ['set/'] }
  const dest = { ...rootPlace, bucket: 'app-backups', prefix: 'group/' }
  const putObject = LocalStore.prototype.put
  t.mock.method(LocalStore.prototype, 'put', async function (this: LocalStore, ...args: Parameters<typeof putObject>) {
    await putObject.apply(this, args)
    const [job] = await app.invoke('jobs', { ids: [id] })
    assert.equal(job.phase, 'copy')
    assert.equal(job.total, 2)
    assert.equal(job.state, 'running')
    assert.equal(app.transfers.busy(rootPlace.profileId), true)
    await app.invoke('cancel', { id })
  })
  const result = await app.invoke('relocate', { ...selected, taskId: id, fromPrefix: '', move: true, dest })
  assert.equal(result.stopped, true)
  assert.equal(result.count, 1)
  assert.equal(result.removed || 0, 0)
  assert.deepEqual(result.failed, [])
  assert.equal((await app.invoke('plan', selected)).count, 2)
  assert.equal((await app.invoke('plan', { ...dest, keys: ['group/set/'] })).count, 1)
  assert.equal((await app.invoke('jobs', { ids: [id] }))[0].state, 'cancelled')
  assert.equal(app.transfers.busy(), false)
})

test('移动期间目标被替换时不删除源对象', async t => {
  const { app } = await instance(t)
  const key = 'source.txt'
  const dest = { ...rootPlace, prefix: 'dest/' }
  await put(app, key, 'original')
  const originalHead = LocalStore.prototype.head
  let checked = false
  t.mock.method(LocalStore.prototype, 'head', async function (this: LocalStore, bucket: string, name: string) {
    const info = await originalHead.call(this, bucket, name)
    if (name === 'dest/' + key && !checked) {
      checked = true
      await this.put(bucket, name, Readable.from('replaced'), { size: 8, contentType: 'text/plain' })
    }
    return info
  })
  const r = await app.invoke('relocate', { ...rootPlace, keys: [key], dest, fromPrefix: '', move: true })
  assert.equal(r.count, 1)
  assert.equal(r.removed, 0)
  assert.match(r.failed[0].message, /目标对象已改变/)
  assert.equal((await app.invoke('preview', { ...rootPlace, key })).content, 'original')
  assert.equal((await app.invoke('preview', { ...rootPlace, key: 'dest/' + key })).content, 'replaced')
})

test('仅对瞬时错误重传同一分片，进度不重复，权限错误和取消立即清理上传', async () => {
  const size = 8 * MB + 5
  const data = Buffer.alloc(size, 19)
  const attempts: number[] = []
  const progress: number[] = []
  const completed: Part[][] = []
  const stop = new AbortController()
  let aborts = 0
  let mode: 'transient' | 'deny' | 'cancel' = 'transient'
  class Receiver extends CloudStore {
    protected async single() { assert.fail('should use multipart') }
    protected async multipart(): Promise<Multipart> {
      return {
        async upload(number, chunk) {
          attempts.push(number)
          assert.deepEqual(chunk, data.subarray((number - 1) * 8 * MB, number * 8 * MB))
          if (mode === 'deny') throw Object.assign(new Error('denied'), { status: 403 })
          if (mode === 'cancel') stop.abort()
          if (attempts.length === 1) throw Object.assign(new Error('transient'), { status: 503 })
          return 'etag' + number
        },
        async complete(parts) { completed.push(parts) },
        async abort() { aborts++ }
      }
    }
  }
  const run = () => new Receiver(draft('s3')).put('bucket', 'object', Readable.from(data), {
    size, contentType: 'application/octet-stream', signal: stop.signal, onProgress: value => progress.push(value)
  })
  await run()
  assert.deepEqual(attempts, [1, 1, 2])
  assert.deepEqual(progress, [8 * MB, size])
  assert.deepEqual(completed, [[{ partNumber: 1, etag: 'etag1' }, { partNumber: 2, etag: 'etag2' }]])
  assert.equal(aborts, 0)
  mode = 'deny'
  attempts.length = 0
  await assert.rejects(run(), /denied/)
  assert.deepEqual(attempts, [1])
  assert.equal(aborts, 1)
  mode = 'cancel'
  attempts.length = 0
  await assert.rejects(run(), { name: 'AbortError' })
  assert.deepEqual(attempts, [1])
  assert.equal(aborts, 2)
  assert.equal(completed.length, 1)
})

test('空文件、编辑冲突、损坏的 UTF-8、预览上限、游标分页与只读约束', async t => {
  const { app } = await instance(t)
  const file = { ...rootPlace, key: '空文件.txt' }
  await put(app, file.key, '')
  const initial = await app.invoke('preview', file)
  assert.equal(initial.content, '')
  await app.invoke('write', { ...file, etag: initial.etag, text: '新内容' })
  await assert.rejects(app.invoke('write', { ...file, etag: initial.etag, text: '旧窗口' }), /变化/)
  await put(app, '大文件.txt', '你'.repeat(400000))
  const large = await app.invoke('preview', { ...rootPlace, key: '大文件.txt' })
  assert.equal(large.truncated, true)
  assert.ok(Buffer.byteLength(large.content) <= MB)
  assert.ok(!large.content.includes('�'))
  await put(app, 'binary.txt', 'abc\0def')
  await assert.rejects(app.invoke('preview', { ...rootPlace, key: 'binary.txt' }), /UTF-8/)
  const full = await app.invoke('list', rootPlace)
  let cursor: string | undefined
  const keys: string[] = []
  do {
    const page = await app.invoke('list', { ...rootPlace, cursor, limit: 2 })
    keys.push(...page.objects.map(i => i.key))
    cursor = page.next
  } while (cursor)
  assert.deepEqual(keys, full.objects.map(x => x.key))
  assert.equal(new Set(keys).size, keys.length)
  await assert.rejects(app.invoke('deleteBucket', rootPlace), /无法删除/)
  for (const key of ['../bad', 'a/../b', '/etc/hosts', './file', 'a\\b', 'bad\0name']) {
    await assert.rejects(app.invoke('head', { ...file, key }), /路径/)
  }
  await assert.rejects(app.invoke('sign', { ...file, seconds: 600 }), /本地对象/)
  await assert.rejects(app.invoke('forget', { id: 'local' }))
  await assert.rejects(app.invoke('save', { ...draft('s3'), endpoint: 'https://example.org/?key=secret' }), /Endpoint/)
})

test('流式 ZIP 下载支持中文和空目录，取消保存不会创建临时文件', async t => {
  const dir = await temp(t)
  const zip = join(dir, 'output.zip')
  let cancelled = true
  const { app } = await instance(t, async () => cancelled ? undefined : zip)
  await app.invoke('mkdir', { ...rootPlace, key: '工作/空文件夹/' })
  await put(app, '工作/中文内容.txt', 'hi 🌟')
  await put(app, '工作/a/b.txt', 'ok')
  const request = { ...rootPlace, keys: ['工作/'], id: randomUUID() }
  const cancel = await app.invoke('download', request)
  assert.equal(cancel.cancelled, true)
  assert.deepEqual(await readdir(dir), [])
  cancelled = false
  const id = randomUUID()
  await app.invoke('download', { ...request, id })
  const archive = await readZip(await readFile(zip))
  assert.equal(archive.get('工作/中文内容.txt')?.toString(), 'hi 🌟')
  assert.ok(archive.has('工作/空文件夹/'))
  assert.equal(archive.get('工作/a/b.txt')?.toString(), 'ok')
  const states = await app.invoke('jobs', { ids: [request.id, id] })
  assert.deepEqual(states.map(x => x.state), ['cancelled', 'done'])
  assert.deepEqual(await readdir(dir), ['output.zip'])
  assert.equal(safeFileName('CON.txt'), '_CON.txt')
  assert.equal(safeFileName('危险:位置/aa?'), '危险_位置_aa_')
})

test('中断上传不替换原对象，长度不符的内容不落盘', async t => {
  const { app, root } = await instance(t)
  const key = 'resume.txt'
  await put(app, key, 'keep')
  const request = { ...rootPlace, key, id: randomUUID(), size: 2 * MB, contentType: 'text/plain', overwrite: true }
  const before = await readdir(join(root, 'objects'))
  async function* delayed() {
    yield Buffer.alloc(MB, 4)
    await new Promise(r => setTimeout(r, 80))
    yield Buffer.alloc(MB, 7)
  }
  const running = app.transfers.upload(request, Readable.from(delayed()))
  setTimeout(() => app.transfers.cancel(request.id), 30)
  await assert.rejects(running)
  assert.equal(app.transfers.status([request.id])[0].state, 'cancelled')
  assert.equal((await app.invoke('preview', { ...rootPlace, key })).content, 'keep')
  await assert.rejects(app.transfers.upload({ ...request, id: randomUUID() }, Readable.from('short')), /不完整/)
  await assert.rejects(app.transfers.upload({ ...request, size: 1, id: randomUUID() }, Readable.from('longer')), /长度/)
  assert.deepEqual(await readdir(join(root, 'objects')), before)
})

test('受限连接只列出指定桶和目录，修改服务地址不复用密钥，服务端不返回明文', { skip: !hasMinio }, async t => {
  const fixture = await minio()
  const { config } = fixture
  t.after(() => fixture.close())
  const { app } = await instance(t)
  const root = await app.invoke('save', config)
  await app.invoke('createBucket', { profileId: root.id, bucket: 'restricted' })
  const input = { ...config, name: '仅目录', bucket: 'restricted', prefix: 'open/' }
  const limited = await app.invoke('save', input)
  const place = { profileId: limited.id, bucket: input.bucket, prefix: input.prefix }
  assert.deepEqual((await app.invoke('buckets', place)).map(b => b.name), ['restricted'])
  await app.invoke('mkdir', { ...place, key: 'open/folder/' })
  assert.deepEqual((await app.invoke('list', place)).objects.map(o => o.key), ['open/folder/'])
  await assert.rejects(app.invoke('list', { ...place, prefix: '' }), /路径超出/)
  await assert.rejects(app.invoke('list', { ...place, bucket: 'other' }), /路径超出/)
  await assert.rejects(app.invoke('mkdir', { ...place, key: 'private/sub/' }), /路径超出/)
  await assert.rejects(app.invoke('deleteBucket', place), /指定桶/)
  await assert.rejects(app.invoke('createBucket', place), /指定桶/)
  const viewer = await app.invoke('save', { ...config, name: '查看数据', readOnly: true })
  const view = { ...place, profileId: viewer.id }
  assert.equal((await app.invoke('list', view)).objects.length, 1)
  await assert.rejects(app.invoke('createBucket', { ...view, bucket: 'blocked' }), /只读/)
  await assert.rejects(app.invoke('deleteBucket', view), /只读/)
  const key = 'open/folder/'
  const shared = { ...view, keys: [key] }
  const plan = await app.invoke('plan', shared)
  await assert.rejects(app.invoke('remove', { ...shared, revision: plan.revision }), /只读/)
  await assert.rejects(app.invoke('mkdir', { ...view, key: 'open/blocked/' }), /只读/)
  await assert.rejects(app.invoke('write', { ...view, key: 'open/stuff.txt', text: 'stop' }), /只读/)
  await assert.rejects(app.transfers.upload({ ...view, key: 'open/new.txt', id: randomUUID(), size: 0, contentType: 'text/plain' }, Readable.from([])), /只读/)
  await assert.rejects(app.invoke('relocate', { ...rootPlace, keys: ['README.md'], dest: view, fromPrefix: '', move: false }), /只读/)
  const copy = { ...shared, dest: rootPlace, fromPrefix: 'open/' }
  await assert.rejects(app.invoke('relocate', { ...copy, move: true }), /只读/)
  assert.equal((await app.invoke('relocate', { ...copy, move: false })).count, 1)
  assert.equal((await app.invoke('plan', shared)).count, 1)
  const safe = JSON.stringify(await app.invoke('init', undefined))
  assert.ok(!safe.includes(config.accessKey) && !safe.includes(config.secretKey))
  const edit = { ...input, id: limited.id, keepCredentials: true, accessKey: '', secretKey: '' }
  await assert.rejects(app.invoke('test', { ...edit, endpoint: 'http://127.0.0.1:1' }), /重新输入/)
  await assert.rejects(app.invoke('save', { ...edit, remembered: true }), /凭证保护/)
  await assert.rejects(app.invoke('test', { ...input, secretKey: 'deliberately-wrong' }))
  await app.invoke('save', { ...edit, name: '新名称' })
  await app.invoke('forget', { id: limited.id })
  await assert.rejects(app.invoke('list', place), /连接不存在/)
})

test('Web 服务拒绝跨站请求、非本机 Host、无自定义请求头，下载令牌只能使用一次', async t => {
  const root = await temp(t)
  const server = await listen({ root, samples, port: 0 })
  t.after(() => server.close())
  const api = server.url + '/api/'
  const headers = { 'x-clouddock-client': '1', 'content-type': 'application/json' }
  assert.equal((await fetch(api + 'init', { method: 'POST', body: 'null' })).status, 403)
  assert.equal((await fetch(api + 'init', { method: 'POST', headers: { ...headers, Origin: 'https://other.invalid' }, body: 'null' })).status, 403)
  const { request } = await import('node:http')
  const hostStatus = await new Promise<number | undefined>((done, fail) => {
    const req = request(api + 'init', { method: 'POST', headers: { ...headers, host: 'fake-host.invalid' } }, res => {
      res.resume()
      done(res.statusCode)
    })
    req.on('error', fail)
    req.end('null')
  })
  assert.equal(hostStatus, 403)
  assert.equal((await fetch(api + 'init', { method: 'POST', headers, body: 'null' })).status, 200)
  const id = randomUUID()
  const r = await fetch(api + 'download', { method: 'POST', headers, body: JSON.stringify({ ...rootPlace, keys: ['README.md'], id }) })
  const path = server.url + (await r.json() as { result: { url: string } }).result.url
  assert.match(await (await fetch(path)).text(), /CloudDock/)
  assert.equal((await fetch(path)).status, 404)
})
