import { Arch, build, Platform } from 'electron-builder'
import { access, readFile } from 'node:fs/promises'
import { writeChecksums } from './checksums.mjs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const target = process.argv[2] || (process.platform === 'darwin' ? 'mac' : 'win')
if (target !== 'mac' && target !== 'win') throw new Error('Unsupported target: ' + target)
if (target === 'mac' && process.platform !== 'darwin') throw new Error('请在 macOS 上打包 Mac 版。')
await Promise.all(['dist/main.cjs', 'dist/preload.cjs', 'dist/ui/index.html'].map(file => access(file))).catch(() => {
  throw new Error('请先运行 npm run build，或使用 npm run package 编译并打包。')
})

if (target === 'win') {
  // Build a small independent handoff process with the Windows .NET Framework.
  const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  execFileSync(compiler, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/out:' + join('dist', 'CloudDock.Update.exe'), join('desktop', 'InstallWindows.cs')], { stdio: 'inherit', windowsHide: true })
} else {
  // Leave space around the mark so it matches the scale of other icons in the Dock.
  const { default: sharp } = await import('sharp')
  await sharp('public/mark.svg', { density: 576 }).resize(824)
    .extend({ top: 100, bottom: 100, left: 100, right: 100, background: 'transparent' })
    .png().toFile('dist/icon-mac.png')
}

const targets = target === 'mac'
  ? Platform.MAC.createTarget(null, Arch.universal)
  : Platform.WINDOWS.createTarget(null, Arch.x64)
await build({ targets, publish: 'never' })
const resources = target === 'mac' ? 'mac-universal/CloudDock.app/Contents/Resources' : 'win-unpacked/resources'
await access(join('release', resources, target === 'mac' ? 'install-macos.sh' : 'CloudDock.Update.exe'))
const license = await readFile('LICENSE')
if (!license.equals(await readFile('release/' + resources + '/CloudDock-LICENSE.txt'))) {
  throw new Error('The packaged CloudDock license does not match LICENSE')
}
await import('./source.mjs')
await writeChecksums(target)
