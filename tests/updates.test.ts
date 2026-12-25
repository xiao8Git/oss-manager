import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { version } from '../package.json'
import { checkRelease, downloadRelease, parseRelease, type Request } from '../server/releases'
import { Updates, type UpdateTarget } from '../server/updates'
import { schemas, validate } from '../server/validation'
import { isNewer, updating } from '../shared/updates'
import { releaseFixture, sum } from './update-release'

async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'clouddock-updates-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6 }))
  return dir
}

async function ready(manager: Updates) {
  for (let i = 0; i < 300; i++) {
    if (!updating(manager.snapshot().phase)) return manager.snapshot()
    await delay(10)
  }
  throw new Error('Update not finished')
}

const idle = () => false
const check = { action: 'check' as const }
const install = { action: 'install' as const, confirmed: true as const, version: '2.10.0' }

test('更新 · 只接受比当前版本高的稳定语义版本，按数字逐段比较', () => {
  assert.equal(isNewer('1.10.0', '1.9.9'), true)
  assert.equal(isNewer('2.0.0', '1.99.999'), true)
  assert.equal(isNewer('1.5.0', '1.5.0-rc.2'), true)
  for (const input of ['1.5.0', '1.4.9', '1.1.1', '1.6', '2.0.0-beta.1', '2.0.0+build', '002.1.0', '../2.0.0', '2.1.0\n'])
    assert.equal(isNewer(input, '1.5.0'), false, input)
  const { data, windows, mac } = releaseFixture()
  for (const change of [{ tag_name: 'v' + version }, { tag_name: 'v1.1.1' }, { tag_name: '2.10.0' },
    { tag_name: 'v2.10.0-beta' }, { draft: true }, { prerelease: true }])
    assert.equal(parseRelease({ ...data, ...change }, version, 'win'), undefined)
  assert.equal(parseRelease(data, version, 'win')?.files?.installer.name, windows.name)
  assert.equal(parseRelease(data, version, 'mac')?.files?.installer.name, mac.name)
  assert.equal(parseRelease(data, version)?.files, undefined)
  assert.throws(() => parseRelease({}, version), /版本信息/)
})

test('更新 · 包名、地址、摘要、大小和清单都必须与固定仓库及平台匹配', () => {
  const { data, windows, sums } = releaseFixture()
  for (const assets of [[windows], [windows, windows, sums], [windows, { ...sums, digest: '' }],
    ...[{ digest: 'sha256:bad' }, { state: 'new' }, { size: 0 }, { size: 1024 ** 3 },
      { name: 'Another-tool.exe' }, { browser_download_url: 'https://example.com/CloudDock.exe' }]
      .map(change => [{ ...windows, ...change }, sums])])
    assert.equal(parseRelease({ ...data, assets }, version, 'win')?.files, undefined)
  for (const extra of [{ url: 'https://example.com' }, { path: '/tmp/out' }, { confirmed: false }, { version: 'v2' }])
    assert.throws(() => validate(schemas.updates, { ...install, ...extra }), /更新请求/)
})

test('更新 · 检查合并并发请求，浏览器服务没有安装能力，错误不会泄漏下载地址', async () => {
  const { request, requests, latest } = releaseFixture()
  const web = new Updates({ request })
  const [first, second] = await Promise.all([web.run(check, idle), web.run(check, idle)])
  assert.deepEqual(first, second)
  assert.equal(first.phase, 'available')
  assert.equal(first.size, undefined)
  assert.deepEqual(requests, [latest])
  await assert.rejects(web.run(install, idle), /重新检查版本/)
  await assert.rejects(web.run({ action: 'open' }, idle), /浏览器/)
  const failed = new Updates({ request: async () => { throw new Error('sensitive-token') } })
  const state = await failed.run(check, idle)
  assert.equal(state.phase, 'error')
  assert.ok(!JSON.stringify(state).includes('sensitive-token'))
  await assert.rejects(checkRelease(async () => new Response(null, { status: 429 }), version, 'mac',
    new AbortController().signal), /暂时限制/)
})

test('更新 · 固定来源、无凭证下载，清单和安装包双校验，下载后仅启动一次', async t => {
  const root = await temp(t)
  const f = releaseFixture()
  let apply = 0
  let staged = ''
  const manager = new Updates({
    request: async (url, options) => {
      assert.equal(options.credentials, 'omit')
      assert.ok(!new Headers(options.headers).has('authorization'))
      return f.request(url, options)
    },
    target: { directory: root, platform: 'win', async prepare(file, next, digest) {
      staged = file
      assert.equal(next, f.version)
      assert.equal(digest, f.windows.digest.slice(7))
      assert.equal(await readFile(file, 'utf8'), 'portable-verified')
      return async () => { apply++ }
    } }
  })
  await assert.rejects(manager.run(install, idle), /重新检查版本/)
  const found = await manager.run(check, idle)
  assert.equal(found.size, f.windows.size)
  assert.equal(found.version, f.version)
  assert.ok(!JSON.stringify(found).includes('browser_download_url'))
  await assert.rejects(manager.run({ ...install, version: '2.9.0' }, idle), /重新检查版本/)
  await assert.rejects(manager.run(install, () => true), /传输任务/)
  assert.deepEqual(f.requests, [f.latest])
  assert.equal((await manager.run(install, idle)).phase, 'downloading')
  await manager.run(install, idle)
  await manager.run(check, idle)
  for (let i = 0; i < 200 && !apply; i++) await delay(10)
  assert.equal(manager.snapshot().phase, 'installing', manager.snapshot().message)
  assert.equal(apply, 1)
  assert.equal(manager.snapshot().received, f.windows.size)
  assert.ok(staged.endsWith(f.windows.name))
  assert.deepEqual(f.requests, [f.latest, f.sums.browser_download_url, f.windows.browser_download_url])
})

test('更新 · 限制 HTTPS 跳转地址，直连中断后可从 GitHub 资源 API 下载', async t => {
  const root = await temp(t)
  const f = releaseFixture()
  const files = parseRelease(f.data, version, 'mac')!.files!
  const signal = new AbortController().signal
  for (const link of ['http://github.com/a', 'https://github.com.example.com/a', 'https://127.0.0.1/',
    'https://test@github.com/a', 'https://github.com:8080/a']) {
    let count = 0
    await assert.rejects(downloadRelease(async () => { count++; return Response.redirect(link) },
      files, root, signal, () => {}), /不受信任/)
    assert.equal(count, 1)
  }
  const request: Request = async (url, options) => {
    if (url === f.mac.browser_download_url) throw new Error('connection reset')
    if (url === 'https://api.github.com/repos/xiao8Git/oss-manager/releases/assets/2')
      return Response.redirect('https://release-assets.githubusercontent.com/mock')
    if (url === 'https://release-assets.githubusercontent.com/mock') return new Response('mac-verified')
    return f.request(url, options)
  }
  const path = await downloadRelease(request, files, root, signal, () => {})
  assert.equal(await readFile(path, 'utf8'), 'mac-verified')
})

test('更新 · 清单被改动、摘要不一致、下载截断或文件超长时不安装并清理临时文件', async t => {
  const root = await temp(t)
  for (const issue of ['manifest', 'mismatch', 'short', 'long', 'hash']) {
    const f = releaseFixture()
    if (issue === 'manifest' || issue === 'mismatch') {
      const wrong = '0'.repeat(64) + f.checksums.slice(64)
      f.contents.set(f.sums.browser_download_url, wrong)
      if (issue === 'mismatch') f.sums.digest = 'sha256:' + sum(wrong)
    } else {
      f.contents.set(f.windows.browser_download_url, 'X'.repeat(f.windows.size + (issue === 'short' ? -1 : issue === 'long' ? 1 : 0)))
    }
    let prepared = false
    const target: UpdateTarget = {
      platform: 'win', directory: root,
      prepare: async () => { prepared = true; throw new Error('must not install') }
    }
    const manager = new Updates({ request: f.request, target })
    await manager.run(check, idle)
    await manager.run(install, idle)
    const state = await ready(manager)
    assert.equal(state.phase, 'available')
    assert.match(state.message!, /校验|大小/)
    assert.equal(prepared, false)
    if (issue === 'manifest' || issue === 'mismatch') assert.equal(f.requests.length, 2)
    for (let i = 0; i < 100 && (await readdir(root)).length; i++) await delay(10)
    assert.deepEqual(await readdir(root), [])
  }
})

test('更新 · 取消下载和安装前检测到传输均保留旧版', async t => {
  const root = await temp(t)
  const f = releaseFixture()
  let started = false
  let blocked = false
  let applied = false
  const manager = new Updates({
    request: async (url, options) => {
      if (url !== f.windows.browser_download_url || started) return f.request(url, options)
      started = true
      return new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(new Error('cancelled'))))
    },
    target: { platform: 'win', directory: root, async prepare() {
      blocked = true
      return async () => { applied = true }
    } }
  })
  await manager.run(check, idle)
  await manager.run(install, idle)
  for (let i = 0; i < 200 && !started; i++) await delay(10)
  assert.equal(started, true)
  await manager.run({ action: 'cancel' }, idle)
  assert.match((await ready(manager)).message!, /已取消/)
  await manager.run(install, () => blocked)
  assert.match((await ready(manager)).message!, /传输任务/)
  assert.equal(applied, false)
})
