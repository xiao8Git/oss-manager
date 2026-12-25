import { createHash } from 'node:crypto'
import { releasesPage } from '../shared/updates'
import type { Request } from '../server/releases'

export const sum = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export function releaseFixture() {
  const version = '2.10.0'
  const prefix = releasesPage + '/download/v' + version + '/'
  const contents = new Map<string, string>()
  function file(id: number, name: string, data: string) {
    const url = prefix + name
    contents.set(url, data)
    return { id, name, size: Buffer.byteLength(data), digest: 'sha256:' + sum(data), state: 'uploaded', browser_download_url: url }
  }
  const windows = file(1, 'CloudDock-' + version + '-win-x64.exe', 'portable-verified')
  const mac = file(2, 'CloudDock-' + version + '-mac-universal.dmg', 'mac-verified')
  const checksums = [windows, mac].map(a => a.digest.slice(7) + '  ' + a.name + '\n').join('')
  const sums = file(3, 'SHA256SUMS.txt', checksums)
  const latest = 'https://api.github.com/repos/xiao8Git/oss-manager/releases/latest'
  const data = { tag_name: 'v' + version, draft: false, prerelease: false, assets: [windows, mac, sums],
    published_at: '2026-12-23T15:02:12Z', body: '优化大目录浏览和递归搜索。\n支持在对象详情中修改内容类型。' }
  const requests: string[] = []
  const request: Request = async url => {
    requests.push(url)
    if (url === latest) return Response.json(data)
    if (contents.has(url)) return new Response(contents.get(url))
    throw new Error('Unexpected request to ' + new URL(url).hostname)
  }
  return { request, requests, latest, data, windows, mac, sums, checksums, contents, version }
}
