import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export async function outputNames(target, metadata = 'package.json') {
  if (target !== 'mac' && target !== 'win') throw new Error('Unsupported target: ' + target)
  const artifact = target === 'mac' ? 'mac-universal.dmg' : 'win-x64.exe'
  const { productName, version } = JSON.parse(await readFile(metadata, 'utf8'))
  return [artifact, 'source.zip'].map(suffix => [productName, version, suffix].join('-'))
}

export async function manifest(directory, names) {
  const lines = []
  for (const name of names) {
    const input = createReadStream(join(directory, name))
    const hash = createHash('sha256')
    for await (const chunk of input) hash.update(chunk)
    if (input.bytesRead === 0) throw new Error('Empty build output: ' + name)
    lines.push(hash.digest('hex') + '  ' + name)
  }
  return lines.join('\n') + '\n'
}

export async function writeChecksums(target) {
  const contents = await manifest('release', await outputNames(target))
  await writeFile('release/SHA256SUMS.txt', contents)
  process.stdout.write(contents)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeChecksums(process.argv[2] || (process.platform === 'darwin' ? 'mac' : 'win'))
}
