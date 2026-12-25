import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { isNewer, releasesPage, stableVersion, type UpdatePlatform } from '../shared/updates'
import { MB, UserError } from './store'

const releasesApi = 'https://api.github.com/repos/xiao8Git/oss-manager/releases'
const manifest = 'SHA256SUMS.txt'
const hosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com',
  'github-releases.githubusercontent.com'])
const release = z.object({
  tag_name: z.string(), draft: z.boolean(), prerelease: z.boolean(), body: z.string().nullish(),
  published_at: z.string().nullish(), assets: z.array(z.object({
    id: z.number().int().positive(), name: z.string(), size: z.number().int(), digest: z.string().nullish(), state: z.string(),
    browser_download_url: z.string()
  }))
})
export type Request = (url: string, options: RequestInit) => Promise<Response>
type Asset = { id: number; name: string; url: string; sha256: string; size: number }
export type Release = {
  version: string; date?: string; notes?: string
  files?: { installer: Asset; sums: Asset }
}

function asset(data: z.infer<typeof release>, name: string, max: number): Asset | undefined {
  const matches = data.assets.filter(item => item.name === name)
  const file = matches[0]
  const url = releasesPage + '/download/' + data.tag_name + '/' + name
  if (matches.length !== 1 || file.state !== 'uploaded' || file.browser_download_url !== url ||
      file.size < 1 || file.size > max || !file.digest || !/^sha256:[0-9a-f]{64}$/.test(file.digest)) return
  return { id: file.id, name, url, sha256: file.digest.slice(7), size: file.size }
}

// The renderer never provides a URL, a checksum, a local path or install arguments.
export function parseRelease(raw: unknown, current: string, platform?: UpdatePlatform): Release | undefined {
  const result = release.safeParse(raw)
  if (!result.success) throw new UserError('无法识别 GitHub 返回的版本信息。')
  const data = result.data
  const version = data.tag_name.replace(/^v/, '')
  if (data.draft || data.prerelease || !stableVersion.test(version) || data.tag_name !== 'v' + version ||
      !isNewer(version, current)) return
  const update: Release = {
    version, date: data.published_at?.match(/^\d{4}-\d\d-\d\d/)?.[0],
    notes: data.body?.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 4000)
  }
  if (platform) {
    const suffix = platform === 'win' ? 'win-x64.exe' : 'mac-universal.dmg'
    const installer = asset(data, 'CloudDock-' + version + '-' + suffix, 768 * MB)
    const sums = asset(data, manifest, 32 * 1024)
    if (installer && sums) update.files = { installer, sums }
  }
  return update
}

async function* chunks(response: Response, limit: number) {
  if (!response.body) throw new UserError('更新服务器返回了空响应。')
  const reader = response.body.getReader()
  try {
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new UserError('下载数据超过预期大小，已停止更新。')
      yield Buffer.from(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function checkRelease(request: Request, current: string, platform: UpdatePlatform | undefined, signal: AbortSignal) {
  const response = await request(releasesApi + '/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CloudDock', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), redirect: 'error', credentials: 'omit'
  })
  if (response.status !== 200) {
    await response.body?.cancel()
    if (response.status === 403 || response.status === 429) throw new UserError('GitHub 暂时限制了检查请求，请稍后重试。')
    throw new UserError('无法获取正式版信息，GitHub 返回 HTTP ' + response.status + '。')
  }
  const parts: Buffer[] = []
  for await (const chunk of chunks(response, MB)) parts.push(chunk)
  return parseRelease(JSON.parse(Buffer.concat(parts).toString('utf8')), current, platform)
}

// GitHub responds with a temporary link to its asset storage. Follow only
// HTTPS redirects to its download hosts, without cookies or authorization.
async function getAsset(request: Request, file: Asset, signal: AbortSignal, fallback = false): Promise<Response> {
  let url = fallback ? releasesApi + '/assets/' + file.id : file.url
  for (let hop = 0; hop < 5; hop++) {
    const target = new URL(url)
    const trusted = (fallback && hop === 0) || hosts.has(target.hostname)
    if (target.protocol !== 'https:' || !trusted || target.port || target.username || target.password)
      throw new UserError('更新下载地址不受信任，已停止更新。')
    let response: Response
    try {
      response = await request(url, {
        headers: { 'User-Agent': 'CloudDock', 'Accept-Encoding': 'identity', Accept: 'application/octet-stream' },
        signal, redirect: 'manual', credentials: 'omit'
      })
    } catch (e) {
      if (fallback || signal.aborted) throw e
      return getAsset(request, file, signal, true)
    }
    if (response.status === 200) {
      const length = response.headers.get('content-length')
      if (length === null || Number(length) === file.size) return response
      await response.body?.cancel()
      throw new UserError('更新文件大小与发布记录不符，已停止更新。')
    }
    await response.body?.cancel()
    if (!fallback && response.status >= 500) return getAsset(request, file, signal, true)
    const link = response.headers.get('location')
    if (!link || ![301, 302, 303, 307, 308].includes(response.status))
      throw new UserError('下载更新文件失败，GitHub 返回 HTTP ' + response.status + '。')
    url = new URL(link, url).href
  }
  throw new UserError('更新下载重定向次数过多。')
}

async function* verified(request: Request, file: Asset, signal: AbortSignal, progress?: (bytes: number) => void) {
  const response = await getAsset(request, file, signal)
  const hash = createHash('sha256')
  let received = 0
  for await (const chunk of chunks(response, file.size)) {
    signal.throwIfAborted()
    hash.update(chunk)
    received += chunk.byteLength
    progress?.(received)
    yield chunk
  }
  if (received !== file.size || hash.digest('hex') !== file.sha256)
    throw new UserError('更新文件的 SHA-256 校验失败，已停止安装。')
}

export async function downloadRelease(request: Request, files: NonNullable<Release['files']>, dir: string,
  signal: AbortSignal, progress: (bytes: number) => void) {
  const { installer, sums } = files
  const fragments: Buffer[] = []
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)])
  for await (const part of verified(request, sums, timeout)) fragments.push(part)
  const checksums = Buffer.concat(fragments).toString('utf8').split(/\r?\n/)
  const entries = checksums.filter(line => line.slice(66) === installer.name)
  if (entries.length !== 1 || entries[0] !== installer.sha256 + '  ' + installer.name)
    throw new UserError('安装包与发布校验清单不匹配，已停止更新。')
  const path = join(dir, installer.name)
  const stalled = new AbortController()
  const download = AbortSignal.any([signal, stalled.signal])
  const timer = setTimeout(() => stalled.abort(), 60000)
  try {
    await pipeline(verified(request, installer, download, bytes => { timer.refresh(); progress(bytes) }),
      createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal: download })
    return path
  } finally { clearTimeout(timer) }
}
