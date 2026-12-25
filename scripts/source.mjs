import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { join, extname } from 'node:path'
import yazl from 'yazl'

const meta = JSON.parse(await readFile('package.json', 'utf8'))
const base = meta.productName + '-' + meta.version
const files = ['.gitattributes', '.gitignore', '.github/workflows/build.yml', '.github/workflows/release.yml',
  'LICENSE', 'README.md', 'package.json', 'package-lock.json', 'index.html',
  'tsconfig.json', 'vite.config.mts', 'playwright.config.ts']
const extensions = new Set(['.ts', '.tsx', '.mts', '.mjs', '.sh', '.ps1', '.cs', '.css', '.svg', '.ico', '.png', '.jpg', '.md'])
async function collect(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = dir + '/' + entry.name
    if (entry.isDirectory()) await collect(path)
    if (entry.isFile() && (extensions.has(extname(path)) || path === 'assets/samples/icons.zip')) files.push(path)
  }
}
for (const dir of ['assets','desktop','docs','public','scripts','server','shared','src','tests']) await collect(dir)
await mkdir('release', { recursive: true })
const path = join('release', base + '-source.zip')
const staged = path + '.' + randomUUID() + '.tmp'
const zip = new yazl.ZipFile()
const output = pipeline(zip.outputStream, createWriteStream(staged, { flags: 'wx' }))
zip.on('error', e => zip.outputStream.destroy(e))
try {
  // Keep the project install policy without ever copying registry credentials.
  zip.addBuffer(Buffer.from('omit=peer\n'), base + '/.npmrc')
  for (const file of files.sort()) zip.addFile(file, base + '/' + file)
  zip.end()
  await output
  await rename(staged, path)
} finally {
  await rm(staged, { force: true })
}
console.log(path, files.length + 1 + ' files')
