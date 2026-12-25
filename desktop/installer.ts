import { execFile, spawn } from 'node:child_process'
import { copyFile, lstat, mkdtemp, rename, rm, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { version } from '../package.json'
import { UserError } from '../server/store'
import type { UpdateTarget } from '../server/updates'

const exec = promisify(execFile)
const manual = '无法安全替换当前程序，请从正式发布页手动更新。'

type Options = {
  executable: string
  portable?: string
  resources: string
  userData: string
  dataOverride: string
  onInstall: () => void
}

// Neither a shell command nor a path is received from the renderer. Wait for
// the independent helper to validate its inputs before asking the app to exit.
export function handoff(program: string, args: string[], onInstall: () => void) {
  return new Promise<void>((resolve, reject) => {
    const helper = spawn(program, args, {
      cwd: tmpdir(), detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
    })
    let done = false
    function fail() {
      if (done) return
      done = true
      clearTimeout(timer)
      helper.stdin.destroy()
      helper.stdout.destroy()
      helper.kill()
      reject(new UserError(manual))
    }
    const timer = setTimeout(fail, 45000)
    helper.once('error', fail)
    helper.once('exit', fail)
    helper.stdin.on('error', fail)
    helper.stdout.on('error', fail)
    let response = ''
    helper.stdout.setEncoding('utf8')
    helper.stdout.on('data', data => {
      if (done) return
      response += data
      if (response.length > 64) return fail()
      if (!response.includes('\n')) return
      if (response.trim() !== 'ready') return fail()
      helper.stdin.end('install\n', () => {
        if (done) return
        done = true
        clearTimeout(timer)
        helper.stdout.destroy()
        helper.unref()
        resolve()
        onInstall()
      })
    })
  })
}

// Authenticode is optional on the project's portable releases. A signed
// installation must never be replaced with an unsigned or different publisher.
const verifyPublisher = `
$ErrorActionPreference = 'Stop'
Import-Module "$PSHOME\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1"
$old = Get-AuthenticodeSignature -LiteralPath $env:CLOUDDOCK_OLD_EXE
$new = Get-AuthenticodeSignature -LiteralPath $env:CLOUDDOCK_NEW_EXE
if ($old.Status -eq 'NotSigned' -and $new.Status -eq 'NotSigned') { exit 0 }
if ($new.Status -ne 'Valid' -or $new.SignatureType -ne 'Authenticode') { exit 1 }
if ($old.Status -ne 'NotSigned' -and ($old.Status -ne 'Valid' -or $old.SignerCertificate.Subject -cne $new.SignerCertificate.Subject)) { exit 1 }
`

function windowsTarget(opts: Options, original: string): UpdateTarget {
  return {
    platform: 'win', directory: dirname(original),
    async prepare(file, next, digest) {
      if (!(await lstat(original)).isFile()) throw new UserError(manual)
      const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      try {
        await exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', verifyPublisher], {
          env: { ...process.env, PSModulePath: join(dirname(powershell), 'Modules'),
            CLOUDDOCK_OLD_EXE: original, CLOUDDOCK_NEW_EXE: file },
          windowsHide: true, timeout: 45000
        })
      } catch { throw new UserError('无法验证 Windows 安装包的发布者，已停止更新。') }
      // The launcher removes its temporary directory when Electron exits.
      // Keep the helper outside that directory and refresh it for every update.
      const helper = join(opts.userData, 'CloudDock.Update.exe')
      const temp = await mkdtemp(join(opts.userData, '.helper-'))
      try {
        const copy = join(temp, 'CloudDock.Update.exe')
        await copyFile(join(opts.resources, 'CloudDock.Update.exe'), copy)
        await rename(copy, helper)
      } finally { await rm(temp, { recursive: true, force: true }).catch(() => {}) }
      return () => handoff(helper, [
        String(process.pid), String(process.ppid), original, file, version, next, digest, opts.dataOverride
      ], opts.onInstall)
    }
  }
}

const run = (command: string, ...args: string[]) => exec(command, args, { timeout: 120000 })
async function bundleInfo(path: string, key: string) {
  const plist = join(path, 'Contents', 'Info.plist')
  const result = await run('/usr/bin/plutil', '-extract', key, 'raw', '-o', '-', plist)
  return result.stdout.trim()
}
async function team(path: string) {
  const info = await run('/usr/bin/codesign', '-dv', '--verbose=4', path)
  const value = /^TeamIdentifier=(.+)$/m.exec(info.stderr)?.[1]
  if (!value) throw new UserError('无法识别应用的签名信息。')
  return value === 'not set' ? undefined : value
}

export async function prepareMac(file: string, original: string, next: string) {
  const stage = dirname(file)
  const app = join(stage, 'CloudDock.app')
  const mount = await mkdtemp(join(tmpdir(), 'clouddock-image-'))
  let attached = false
  try {
    await run('/usr/bin/hdiutil', 'attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, file)
    attached = true
    const source = join(mount, 'CloudDock.app')
    if (!(await lstat(source)).isDirectory()) throw new UserError(manual)
    await run('/usr/bin/ditto', source, app)
  } finally {
    if (attached) await run('/usr/bin/hdiutil', 'detach', mount)
    await rmdir(mount).catch(() => {})
  }
  const id = 'io.clouddock.manager'
  if (!(await lstat(original)).isDirectory() || await bundleInfo(original, 'CFBundleIdentifier') !== id ||
      await bundleInfo(app, 'CFBundleIdentifier') !== id || await bundleInfo(app, 'CFBundleShortVersionString') !== next ||
      await bundleInfo(app, 'CFBundleExecutable') !== 'CloudDock') throw new UserError(manual)
  await run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
  const installedTeam = await team(original)
  const newTeam = await team(app)
  if (installedTeam && installedTeam !== newTeam) throw new UserError('新版 Mac 应用的签名团队与当前版本不一致。')
  if (newTeam) await run('/usr/sbin/spctl', '--assess', '--type', 'execute', app)
  await unlink(file)
}

export function updateTarget(opts: Options): UpdateTarget | undefined {
  if (process.platform === 'win32' && opts.portable && isAbsolute(opts.portable) &&
      /\.exe$/i.test(opts.portable) && !opts.portable.startsWith('\\\\')) return windowsTarget(opts, opts.portable)
  if (process.platform !== 'darwin') return
  const original = dirname(dirname(dirname(opts.executable)))
  if (!basename(original).endsWith('.app')) return
  return {
    platform: 'mac', directory: dirname(original),
    async prepare(file, next) {
      try { await prepareMac(file, original, next) }
      catch (e) {
        if (e instanceof UserError) throw e
        throw new UserError('Mac 安装包验证或挂载失败，请从正式发布页手动更新。')
      }
      return () => handoff('/bin/bash', [
        join(opts.resources, 'install-macos.sh'), String(process.pid), original, dirname(file), opts.dataOverride
      ], opts.onInstall)
    }
  }
}
