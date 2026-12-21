import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const { productName, version } = JSON.parse(await readFile('package.json', 'utf8'))
const lines = []
for (const suffix of ['win-x64.exe', 'source.zip']) {
  const name = [productName, version, suffix].join('-')
  const input = createReadStream(join('release', name))
  const hash = createHash('sha256')
  for await (const chunk of input) hash.update(chunk)
  if (input.bytesRead === 0) throw new Error('Empty build output: ' + name)
  lines.push(hash.digest('hex') + '  ' + name)
}
await writeFile('release/SHA256SUMS.txt', lines.join('\n') + '\n', 'utf8')
console.log(lines.join('\n'))
