import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { S3Store } from '../server/providers/s3'
import { listOos } from '../server/providers/oos-list'
import { searchByName } from '../server/search'
import { oosKeys, oosServer, order } from './oos-server'

const query = { prefix: '', limit: 1000, recursive: false }
async function setup(t: TestContext, keys: string[], options: Parameters<typeof oosServer>[1], v1 = true) {
  const api = await oosServer(keys, options)
  const store = new S3Store({ ...api.config, listV1: v1 })
  t.after(() => { store.close(); api.close() })
  return {
    store, requests: api.requests,
    list: (cursor?: string, extra = {}) => store.list(api.config.bucket, { ...query, cursor, ...extra })
  }
}

for (const mode of ['normal', 'false-end', 'no-marker', 'no-flag', 'no-both'] as const) {
  test('天翼云 V1 · 每页 1000 跨越服务端批次且不漏项或重项 · ' + mode, async t => {
    const keys = oosKeys(2347)
    const { list, requests } = await setup(t, keys, { mode, cap: mode === 'normal' ? 500 : 213 })
    const pages = []
    let cursor: string | undefined
    do {
      const page = await list(cursor)
      pages.push(page.objects.map(x => x.key))
      cursor = page.next
      assert.ok(pages.length <= 3, 'repeated pages')
    } while (cursor)
    assert.deepEqual(pages.map(p => p.length), [1000, 1000, 347])
    assert.deepEqual(pages.flat(), keys)
    assert.ok(requests.every(r => r.method === 'GET' && r.limit > 0 && r.limit <= 500 && !r.v2))
    assert.ok(requests.some(r => r.marker === keys[999]))
    assert.ok(requests.length < 24)
  })
}

test('天翼云 V1 · 恰好满页时确认末页，1001 项有且仅有 1 项留在下一页', async t => {
  for (const n of [0, 499, 500, 999, 1000, 1001, 2000]) {
    const keys = oosKeys(n)
    const { list, requests } = await setup(t, keys, { mode: 'false-end', encoded: false })
    const first = await list()
    assert.deepEqual(first.objects.map(x => x.key), keys.slice(0, 1000))
    assert.equal(!!first.next, n > 1000, String(n))
    if (n > 1000) {
      const last = await list(first.next)
      assert.deepEqual(last.objects.map(x => x.key), keys.slice(1000))
      assert.equal(last.next, undefined)
    }
    assert.ok(requests.length <= 6)
  }
})

test('天翼云 · 目录占位、混合前缀、特殊字符和递归列举均保留原始对象键', async t => {
  const prefix = '目录 +%2F/'
  const keys = [prefix, ...oosKeys(998, prefix), prefix + 'a.txt', prefix + '末尾/1.txt', prefix + '末尾/2.txt',
    prefix + '🙂/3.txt', '其他文件.txt']
  const { list, requests } = await setup(t, keys, { mode: 'no-marker' })
  const first = await list(undefined, { prefix, excludeKey: prefix })
  assert.equal(first.objects.length, 1000)
  assert.equal(first.objects.filter(x => x.folder).length, 1)
  assert.equal(first.next, prefix + '末尾/')
  const second = await list(first.next, { prefix, excludeKey: prefix })
  assert.deepEqual(second.objects.map(x => x.key), [prefix + '🙂/'])
  assert.equal(second.next, undefined)
  const recursive = await list(undefined, { prefix, recursive: true })
  assert.equal(recursive.objects[0].key, prefix)
  assert.equal(recursive.objects.length, 1000)
  const last = await list(recursive.next, { prefix, recursive: true })
  assert.deepEqual([...recursive.objects, ...last.objects].map(x => x.key), keys.filter(k => k.startsWith(prefix)).sort(order))
  assert.ok(requests.every(r => r.prefix === prefix))
  assert.ok(requests.some(r => r.delimiter === '') && requests.some(r => r.delimiter === '/'))
})

test('天翼云 · 未提供 NextMarker 时以文件和目录中的 UTF-8 最大键续查', async t => {
  const keys = ['a.txt', '\uE000.txt', '🙂/file.txt', '🙃.txt']
  const { list } = await setup(t, keys, { mode: 'no-marker' })
  const first = await list(undefined, { limit: 3 })
  assert.equal(first.next, '🙂/')
  const last = await list(first.next, { limit: 3 })
  assert.deepEqual(last.objects.map(x => x.key), ['🙃.txt'])
})

test('天翼云 · 重叠的分页边界仅显示一次', async t => {
  const keys = oosKeys(1089)
  const { list } = await setup(t, keys, { inclusive: true })
  const first = await list()
  const second = await list(first.next)
  assert.equal(first.objects.length, 1000)
  assert.deepEqual([...first.objects, ...second.objects].map(x => x.key), keys)
  assert.equal(second.next, undefined)
})

test('天翼云 V2 · 有令牌时原样使用，缺失令牌时使用 StartAfter', async t => {
  const keys = oosKeys(1555)
  for (const mode of ['normal', 'no-flag', 'false-end', 'no-marker'] as const) {
    const { list, requests } = await setup(t, keys, { mode }, false)
    const first = await list()
    assert.equal(first.objects.length, 1000)
    assert.ok(first.next)
    const second = await list(first.next)
    assert.deepEqual([...first.objects, ...second.objects].map(x => x.key), keys)
    assert.equal(second.next, undefined)
    assert.ok(requests.every(r => r.v2 && !r.marker))
    if (mode === 'normal' || mode === 'no-flag') {
      const continued = mode === 'no-flag' ? requests.slice(1, -1) : requests.slice(1)
      assert.ok(continued.length >= 3 && continued.every(r => r.token.startsWith('opaque+/=%2F:') && !r.after))
      if (mode === 'no-flag') assert.equal(requests.at(-1)?.after, keys.at(-1))
    } else {
      assert.ok(requests.slice(1).every(r => keys.includes(r.after) && !r.token))
    }
  }
})

test('天翼云 · 不吞掉第二批错误或重复游标，异常时停止请求', async t => {
  const loop = await setup(t, oosKeys(1010), { mode: 'loop' })
  await assert.rejects(loop.list(), /重复的分页标记/)
  assert.equal(loop.requests.length, 2)
  const denied = await setup(t, oosKeys(1010), { mode: 'deny-second' })
  await assert.rejects(denied.list(), { name: 'AccessDenied' })
  assert.equal(denied.requests.length, 2)
  await assert.rejects(listOos(query, true, async () => ({ truncated: true, objects: [] })), /未返回下一页/)
  await assert.rejects(listOos({ ...query, prefix: 'scope/' }, true, async () =>
    ({ truncated: false, objects: [{ key: 'elsewhere/example.txt', size: 0, folder: false }] })), /超出/)
})

test('其他 S3 预设仍直接发送原始 max-keys，不启用天翼云的兼容策略', async t => {
  const api = await oosServer(oosKeys(1100))
  const store = new S3Store({ ...api.config, provider: 's3', listV1: false })
  t.after(() => { store.close(); api.close() })
  const first = await store.list(api.config.bucket, query)
  assert.equal(first.objects.length, 1000)
  assert.ok(first.next)
  assert.deepEqual(api.requests.map(x => x.limit), [1000])
})

test('递归搜索 · 跨页查找深层文件名，第二页从匹配位置恢复，不越过当前目录', async t => {
  const prefix = '限定 +%2F/'
  const matches = Array.from({ length: 1017 }, (_, i) => prefix + 'b/目录/' + String(i).padStart(4, '0') + '/报表 #.csv')
  matches.push(prefix + '报表归档/2026.csv')
  const keys = [...oosKeys(1170, prefix + 'a/'), ...matches, ...oosKeys(542, prefix + 'c/'), '外部/报表.csv']
  for (const v1 of [true, false]) {
    const { store, requests } = await setup(t, keys, { mode: 'false-end' }, v1)
    const input = { bucket: 'oos-test', profileId: 'test', prefix, search: '报表', recursive: true }
    const first = await searchByName(store, input, 1000)
    assert.equal(first.objects.length, 1000)
    assert.ok(first.next)
    const second = await searchByName(store, { ...input, cursor: first.next }, 1000)
    assert.equal(second.next, undefined)
    assert.deepEqual([...first.objects, ...second.objects].map(x => x.key), matches)
    assert.deepEqual((await searchByName(store, { ...input, search: '不存在' }, 1000)).objects, [])
    assert.ok(requests.every(r => r.prefix === prefix && !r.delimiter && r.method === 'GET'))
  }
})

test('递归搜索 · 取消、无效游标和已改变的结果不会悄悄跳过文件', async t => {
  const { store, requests } = await setup(t, oosKeys(1200), {})
  const input = { bucket: 'oos-test', profileId: 'test', prefix: '', search: '00' }
  await assert.rejects(searchByName(store, input, 1000, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(searchByName(store, { ...input, cursor: 'broken' }, 1000), /标记无效/)
  assert.equal(requests.length, 0)
  await assert.rejects(searchByName(store, { ...input, cursor: '[null,"deleted"]' }, 1000), /发生了变化/)
})

test('天翼云 · 缺少结束信息且响应小于请求的 MaxKeys 时仍然继续', async () => {
  const keys = ['a/', 'b.txt', 'c.txt']
  const result = await listOos(query, true, async (maxKeys, cursor) => ({
    maxKeys, objects: keys.filter(key => !cursor || key > cursor).slice(0, 1)
      .map(key => ({ key, folder: key.endsWith('/'), size: 0 }))
  }))
  assert.deepEqual(result.objects.map(x => x.key), keys)
  assert.equal(result.next, undefined)
})
