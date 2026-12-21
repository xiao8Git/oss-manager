import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { prepareRelease } from '../scripts/prepare-release.mjs'
import { verifyReleaseBuild } from '../scripts/verify-release-build.mjs'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const tag = 'v' + version

test('发布 · 常规手动发布只接受本仓库 main 上成功的同提交构建', () => {
  const input = { repository: 'owner/repo', commit: 'abc', tag, retry: false }
  const run = {
    repository: { id: 1, full_name: input.repository }, head_repository: { id: 1 },
    event: 'push', status: 'completed', path: '.github/workflows/build.yml',
    head_sha: 'abc', head_branch: 'main', conclusion: 'success'
  }
  assert.equal(verifyReleaseBuild(run, input), input.commit)
  for (const change of [
    { head_repository: { id: 2 } }, { event: 'pull_request' }, { status: 'in_progress' },
    { path: 'other.yml' }, { head_sha: 'other' }, { head_branch: tag }, { conclusion: 'failure' }
  ]) assert.throws(() => verifyReleaseBuild({ ...run, ...change }, input))
})

test('发布 · 仅补发同一标签双平台通过、签名失败且尚未发布的产物', () => {
  const input = { repository: 'owner/repo', commit: 'abc', tag, retry: true }
  const run = {
    id: 42, run_attempt: 1, repository: { id: 1, full_name: input.repository }, head_repository: { id: 1 },
    event: 'push', status: 'completed', path: '.github/workflows/build.yml',
    head_sha: 'abc', head_branch: tag, conclusion: 'failure'
  }
  const job = { run_id: 42, run_attempt: 1, head_sha: 'abc', status: 'completed' }
  const jobs = [
    { ...job, name: 'macOS Universal · build and test', conclusion: 'success' },
    { ...job, name: 'Windows x64 · build and test', conclusion: 'success' },
    { ...job, name: 'Publish GitHub Release / stage', conclusion: 'failure',
      steps: [{ name: 'Sign macOS app and DMG, notarize and staple', conclusion: 'failure' }] },
    { ...job, name: 'Publish GitHub Release / publish', conclusion: 'skipped' }
  ]
  function check(record, rows, windowsSigned = false) {
    return verifyReleaseBuild(record, { ...input, windowsSigned }, attempt => {
      assert.equal(attempt, 1)
      return { jobs: rows, total_count: rows.length }
    })
  }
  assert.equal(check(run, jobs), 'abc')
  const withWindows = conclusion => [...jobs, { ...job, name: 'Sign Windows with SignPath', conclusion }]
  assert.equal(check(run, withWindows('skipped')), 'abc')
  assert.equal(check(run, withWindows('success'), true), 'abc')
  assert.throws(() => check(run, jobs, true))
  assert.throws(() => check(run, withWindows('skipped'), true))
  assert.throws(() => check(run, withWindows('success')))
  assert.throws(() => check(run, withWindows('failure'), true))
  for (const change of [
    { head_branch: 'main' }, { head_sha: 'other' }, { conclusion: 'success' },
    { event: 'pull_request' }, { head_repository: { id: 2 } }
  ]) assert.throws(() => check({ ...run, ...change }, jobs))
  for (const [index, change] of [
    [0, { conclusion: 'failure' }], [1, { name: jobs[0].name }], [1, { run_attempt: 2 }],
    [2, { steps: [{ name: 'Verify tag and build provenance', conclusion: 'failure' }] }],
    [2, { run_id: 6 }], [3, { conclusion: 'success' }]
  ]) assert.throws(() => check(run, jobs.map((j, i) => i === index ? { ...j, ...change } : j)))
  assert.throws(() => check(run, jobs.slice(1)))
})

function filesFor(version) {
  const base = 'CloudDock-' + version
  return { dmg: base + '-mac-universal.dmg', exe: base + '-win-x64.exe', source: base + '-source.zip' }
}
const { dmg, exe, source } = filesFor(version)
const sums = 'SHA256SUMS.txt'
const checksum = (name, data) => createHash('sha256').update(data).digest('hex') + '  ' + name + '\n'

async function fixture(t, buildVersion = version) {
  const { dmg, exe, source } = filesFor(buildVersion)
  const root = await mkdtemp(join(tmpdir(), 'clouddock-release-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const mac = join(root, 'CloudDock-macos-universal')
  const win = join(root, 'CloudDock-windows-x64')
  for (const [dir, file, zip] of [[mac, dmg, 'mac zip'], [win, exe, 'win zip']]) {
    await mkdir(dir)
    await writeFile(join(dir, file), file)
    await writeFile(join(dir, source), zip)
    await writeFile(join(dir, sums), checksum(file, file) + checksum(source, zip))
  }
  return { root, mac, win, out: join(root, 'publish') }
}

test('发布 · 保留两个安装包和一份源码，为三个文件生成统一校验清单', async t => {
  const { root, mac, out } = await fixture(t)
  await writeFile(join(mac, 'unexpected.txt'), 'not a release asset')
  await prepareRelease(tag, root, out)
  assert.deepEqual((await readdir(out)).sort(), [dmg, exe, source, sums].sort())
  assert.equal(await readFile(join(out, sums), 'utf8'),
    checksum(dmg, dmg) + checksum(exe, exe) + checksum(source, 'mac zip'))
  await assert.rejects(prepareRelease(tag, root, out), { code: 'EEXIST' })
})

test('发布 · 版本不匹配、安装包损坏或缺失时禁止发布', async t => {
  const { root, mac, win, out } = await fixture(t)
  await assert.rejects(prepareRelease(tag + '-wrong', root, out), /version tag/)
  await writeFile(join(win, exe), 'corrupt')
  await assert.rejects(prepareRelease(tag, root, out), /Checksum mismatch/)
  await rm(join(mac, dmg))
  await assert.rejects(prepareRelease(tag, root, out), { code: 'ENOENT' })
  await assert.rejects(readdir(out), { code: 'ENOENT' })
})

test('发布 · 验证旧标签使用对应提交的版本，默认仍要求当前版本', async t => {
  const previous = '1.1.0'
  const { root, out } = await fixture(t, previous)
  const metadata = join(root, 'tagged-package.json')
  const olderTag = 'v' + previous
  await writeFile(metadata, JSON.stringify({ productName: 'CloudDock', version: previous }))
  await assert.rejects(prepareRelease(olderTag, root, out), /version tag/)
  await assert.rejects(prepareRelease(tag, root, out, metadata), /version tag/)
  await prepareRelease(olderTag, root, out, metadata)
  assert.deepEqual((await readdir(out)).sort(), [...Object.values(filesFor(previous)), sums].sort())
})
