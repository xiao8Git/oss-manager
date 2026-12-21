import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export async function writeChecksums(target) {
  if (target !== 'mac' && target !== 'win') throw new Error('Unsupported target: ' + target)
  const artifact = target === 'mac' ? 'mac-universal.dmg' : 'win-x64.exe'
  const { productName, version } = JSON.parse(await readFile('package.json', 'utf8'))
  const lines = []
  for (const suffix of [artifact, 'source.zip']) {
    const name = [productName, version, suffix].join('-')
    const input = createReadStream(join('release', name))
    const hash = createHash('sha256')
    for await (const chunk of input) hash.update(chunk)
    if (input.bytesRead === 0) throw new Error('Empty build output: ' + name)
    lines.push(hash.digest('hex') + '  ' + name)
  }
  await writeFile('release/SHA256SUMS.txt', lines.join('\n') + '\n', 'utf8')
  console.log(lines.join('\n'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeChecksums(process.argv[2] || (process.platform === 'darwin' ? 'mac' : 'win'))
}
