import test from 'node:test'
import assert from 'node:assert/strict'
import { listPage } from '../server/listing'
import type { Query } from '../server/store'
import type { Listing } from '../shared/model'

const input = { profileId: 'test', bucket: 'sample', prefix: 'root/' }
const row = (key: string) => ({ key, folder: key.endsWith('/'), size: 0 })

// A fixed sequence of service batches split independently of the UI limit.
// Tokens intentionally contain JSON punctuation, a NUL and literal escapes.
function service(batches: string[][]) {
  const tokens = batches.map((_, i) => i ? '\0page+"%2F# ' + i : undefined)
  const requests: Query[] = []
  return {
    requests,
    async list(_bucket: string, query: Query) {
      const n = tokens.indexOf(query.cursor)
      assert.notEqual(n, -1)
      requests.push(query)
      return { objects: batches[n].map(row), next: tokens[n + 1] }
    }
  }
}

async function collect(batches: string[][], limit: number, options: Partial<Listing> = {}) {
  const store = service(batches)
  const keys: string[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await listPage(store, { ...input, ...options, cursor }, limit)
    if (page.next) {
      assert.equal(page.objects.length, limit)
      assert.ok(!seen.has(page.next))
      seen.add(page.next)
    } else if (keys.length) assert.ok(page.objects.length)
    keys.push(...page.objects.map(item => item.key))
    cursor = page.next
  } while (cursor)
  return keys
}

test('跨页目录优先 · 前后页跨越多个原始批次，目录和文件都不重不漏', async () => {
  for (const count of [0, 1, 2, 13, 51]) {
    for (const every of [1, 2, 5, 1000]) {
      const keys = Array.from({ length: count }, (_, i) => 'root/列 +' + i + (i % every === every - 1 ? '/' : '#%2F.txt'))
      const expected = [...keys.filter(k => k.endsWith('/')), ...keys.filter(k => !k.endsWith('/'))]
      for (const batch of [1, 4, 17, 80]) {
        const pages = [['root/', 'other/hidden'], []]
        for (let i = 0; i < count; i += batch) pages.push(keys.slice(i, i + batch))
        for (const size of [1, 3, 10, 20, 1000]) assert.deepEqual(await collect(pages, size), expected)
      }
    }
  }
})

test('目录优先 · 文件组沿用原始游标，不重复从头扫描，空批次和重复键不计数', async () => {
  const store = service([['root/a', 'root/a'], [], ['root/b', 'root/c'], ['root/z/', 'root/z/']])
  const one = await listPage(store, input, 2)
  assert.deepEqual(one.objects.map(x => x.key), ['root/z/', 'root/a'])
  assert.ok(one.next)
  assert.equal(store.requests.length, 4)
  const two = await listPage(store, { ...input, cursor: one.next }, 2)
  assert.deepEqual(two.objects.map(x => x.key), ['root/b', 'root/c'])
  assert.equal(two.next, undefined)
  assert.equal(store.requests.length, 6)
  assert.ok(store.requests[4].cursor)
  const quick = await listPage(store, { ...input, foldersFirst: false }, 20)
  assert.deepEqual(quick.objects.map(x => x.key), ['root/a'])
  assert.equal(store.requests.length, 7)
  assert.equal(store.requests.at(-1)?.limit, 20)
  assert.equal(quick.next, store.requests[1].cursor)
})

test('目录优先 · 递归文件名匹配、按路径查找和快速分页均只返回指定范围', async () => {
  const pages = [['root/组/报表.txt', 'root/报表/a.csv'], ['root/其他.txt', 'root/报表/', 'other/报表.txt']]
  const query = { recursive: true, search: '报表' }
  assert.deepEqual(await collect(pages, 1, query), ['root/报表/', 'root/组/报表.txt', 'root/报表/a.csv'])
  assert.deepEqual(await collect(pages, 1, { ...query, foldersFirst: false }), ['root/组/报表.txt', 'root/报表/a.csv', 'root/报表/'])
  assert.deepEqual(await collect(pages, 2, { ...query, search: '报表/' }), ['root/报表/', 'root/报表/a.csv'])
})

test('目录优先 · 游标失效、循环和取消扫描均停止读取', async () => {
  const batches = [['root/a'], ['root/b/'], ['root/c/']]
  const store = service(batches)
  const first = await listPage(store, input, 1)
  assert.ok(first.next)
  batches[2] = ['root/changed/']
  await assert.rejects(listPage(store, { ...input, cursor: first.next }, 1), /发生了变化/)
  await assert.rejects(listPage(store, { ...input, cursor: '["all",null,"root/a"]' }, 1), /标记无效/)
  let calls = 0
  await assert.rejects(listPage({ async list() {
    calls++
    return { objects: [], next: calls === 2 ? 'second' : 'first' }
  } }, input, 20), /重复的分页标记/)
  assert.equal(calls, 3)
  const controller = new AbortController()
  await assert.rejects(listPage({ async list() {
    controller.abort()
    return { objects: [], next: 'ignored' }
  } }, input, 20, controller.signal), { name: 'AbortError' })
})
