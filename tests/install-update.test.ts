import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { version } from '../package.json'
import { prepareMac } from '../desktop/installer'
import { sum } from './update-release'

const exec = promisify(execFile)
const next = (Number(version.split('.')[0]) + 1) + '.0.0'
async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'CloudDock 更新 & test-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8 }))
  const stage = join(root, '.clouddock-update-example')
  await mkdir(stage)
  return { root, stage }
}

test('Windows 更新 · 独立启动器退出后替换便携版并重新打开原路径', {
  skip: process.platform !== 'win32', timeout: 95000
}, async t => {
  const { root, stage } = await sandbox(t)
  const compiler = join(process.env.SystemRoot!, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const compile = (source: string, exe: string) => exec(compiler, [
    '/nologo', '/platform:x64', '/codepage:65001', '/out:' + exe, source
  ], { windowsHide: true })
  const build = async (release: string, out: string, body: string) => {
    const source = join(root, 'fixture-' + release + '.cs')
    await writeFile(source, `using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
[assembly: AssemblyProduct("CloudDock")]
[assembly: AssemblyInformationalVersion("${release}")]
class TestLauncher { static int Main(string[] args) { ${body} } }`)
    await compile(source, out)
  }
  const current = join(root, 'CloudDock portable.exe')
  const update = join(stage, 'CloudDock-' + next + '-win-x64.exe')
  const resources = join(root, 'resources')
  const data = join(root, 'profile')
  await mkdir(resources)
  await mkdir(data)
  await compile(resolve('desktop/InstallWindows.cs'), join(resources, 'CloudDock.Update.exe'))
  // Use two disposable .NET programs. The old one waits for a Node child
  // just like the NSIS launcher waits for Electron. The new one records argv.
  await build(version, current, `
    var info = new ProcessStartInfo(args[0], "--require tsx/cjs \\"" + args[1] + "\\"");
    info.UseShellExecute = false;
    var child = Process.Start(info);
    child.WaitForExit();
    return child.ExitCode;
  `)
  await build(next, update, `
    File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "started"), args[0]);
    return 0;
  `)
  const digest = sum(await readFile(update))
  const driver = join(root, 'desktop.cjs')
  await writeFile(driver, `const { updateTarget } = require(process.cwd() + '/desktop/installer.ts')
const target = updateTarget({
  resources: ${JSON.stringify(resources)}, portable: ${JSON.stringify(current)}, executable: process.execPath,
  userData: ${JSON.stringify(data)}, dataOverride: ${JSON.stringify(data)}, onInstall() {}
})
target.prepare(${JSON.stringify(update)}, '${next}', '${digest}').then(start => start())
  .catch(e => { console.error(e); process.exitCode = 1 })
`)
  await exec(current, [process.execPath, driver], { windowsHide: true, timeout: 80000 })
  for (let i = 0; i < 250 && (await readdir(root)).includes('.clouddock-update-example'); i++) await delay(40)
  assert.equal(await readFile(join(root, 'started'), 'utf8'), '--user-data-dir=' + data)
  assert.equal(sum(await readFile(current)), digest)
  assert.ok(!(await readdir(root)).includes('.clouddock-update-example'))
})

test('macOS 更新 · 验证真实临时 DMG 的版本、应用标识和签名，模拟启动失败回退', {
  skip: process.platform !== 'darwin', timeout: 120000
}, async t => {
  const { root, stage } = await sandbox(t)
  const image = join(root, 'image')
  const original = join(root, 'CloudDock.app')
  const candidate = join(image, 'CloudDock.app')
  const dmg = join(stage, 'CloudDock-' + next + '-mac-universal.dmg')
  const main = join(root, 'probe.c')
  await writeFile(main, 'int main(void) { return 0; }')
  for (const [app, release] of [[original, version], [candidate, next]]) {
    const bin = join(app, 'Contents', 'MacOS')
    await mkdir(bin, { recursive: true })
    await exec('/usr/bin/clang', [main, '-o', join(bin, 'CloudDock')])
    await writeFile(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>io.clouddock.manager</string>
<key>CFBundleExecutable</key><string>CloudDock</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>${release}</string>
<key>CFBundleShortVersionString</key><string>${release}</string>
</dict></plist>`)
    await exec('/usr/bin/codesign', ['--force', '-s', '-', app])
  }
  await exec('/usr/bin/hdiutil', ['create', '-quiet', '-format', 'UDZO', '-srcfolder', image, dmg])
  const wrong = join(root, '.clouddock-update-wrong')
  await mkdir(wrong)
  const invalid = join(wrong, 'wrong.dmg')
  await copyFile(dmg, invalid)
  await assert.rejects(prepareMac(invalid, original, version), /替换/)
  await prepareMac(dmg, original, next)
  const info = () => readFile(join(original, 'Contents', 'Info.plist'), 'utf8')
  const script = await readFile('desktop/install-macos.sh', 'utf8')
  // Do not register or start the synthetic app. Substitute Launch Services only.
  const simulate = async (success: boolean) => {
    const helper = join(root, 'helper.sh')
    await writeFile(helper, script.replaceAll('/usr/bin/open', success ? '/usr/bin/true' : '/usr/bin/false'))
    const proc = execFile('/bin/bash', [helper, '99999999', original, stage, ''])
    proc.stdin!.end('install\n')
    return new Promise(resolve => proc.on('exit', resolve))
  }
  assert.equal(await simulate(false), 6)
  assert.ok((await info()).includes('<string>' + version + '</string>'))
  assert.equal(await simulate(true), 0)
  assert.ok((await info()).includes('<string>' + next + '</string>'))
  assert.ok(!(await readdir(root)).includes('.clouddock-update-example'))
})
