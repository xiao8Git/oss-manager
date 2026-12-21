import sharp from 'sharp'
import pngToIco from 'png-to-ico'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import yazl from 'yazl'
import { buffer } from 'node:stream/consumers'

await mkdir('assets/samples', { recursive: true })
const icon = await readFile('public/mark.svg')
const png = await sharp(icon, { density: 500 }).resize(512).png().toBuffer()
await writeFile('assets/icon.png', png)
await writeFile('assets/icon.ico', await pngToIco(png))
const cover = await sharp('assets/wallpaper.svg').resize(1440, 900).png().toBuffer()
await writeFile('assets/samples/cover.png', cover)
await sharp(cover).resize(900).jpeg().toFile('assets/samples/thumbnail.jpg')
const zip = new yazl.ZipFile()
zip.addBuffer(icon, 'clouddock.svg')
zip.addBuffer(png, 'clouddock.png')
zip.end()
await writeFile('assets/samples/icons.zip', await buffer(zip.outputStream))
await writeFile('assets/samples/logo.svg', icon)
