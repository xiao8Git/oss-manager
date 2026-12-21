import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifest, outputNames } from './checksums.mjs'

export async function prepareRelease(tag, artifacts, output, metadata = 'package.json') {
  const { version, productName } = JSON.parse(await readFile(metadata, 'utf8'))
  if (productName !== 'CloudDock') throw new Error('Unexpected product in release metadata')
  if (tag !== 'v' + version || !/^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) {
    throw new Error('Expected a version tag matching package.json: v' + version)
  }

  const mac = join(artifacts, 'CloudDock-macos-universal')
  const win = join(artifacts, 'CloudDock-windows-x64')
  const macFiles = await outputNames('mac', metadata)
  const winFiles = await outputNames('win', metadata)
  for (const [dir, names] of [[mac, macFiles], [win, winFiles]]) {
    const recorded = await readFile(join(dir, 'SHA256SUMS.txt'), 'utf8')
    if (await manifest(dir, names) !== recorded.replaceAll('\r\n', '\n')) {
      throw new Error('Checksum mismatch in ' + dir)
    }
  }

  // ZIP timestamps differ across runners. Publish one verified source archive.
  const [dmg, source] = macFiles
  const [exe] = winFiles
  await mkdir(output)
  await copyFile(join(mac, dmg), join(output, dmg))
  await copyFile(join(win, exe), join(output, exe))
  await copyFile(join(mac, source), join(output, source))
  await writeFile(join(output, 'SHA256SUMS.txt'), await manifest(output, [dmg, exe, source]))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await prepareRelease(...process.argv.slice(2))
}
