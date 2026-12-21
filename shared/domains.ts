import type { AccessDomain, DomainSettings, ProviderKind } from './model'
import { isS3 } from './providers'

// Keep validation identical in the editor and in the local service. Check the raw
// input too, since URL parsing can silently normalize paths like /a/.. to /.
export function normalizeDomain(value: string): string {
  const raw = value.trim()
  if (!raw || raw.length > 512 || !/^(?:https?:\/\/)?[^/?#\\@%\s\x00-\x1f\x7f]+\/?$/i.test(raw)) {
    throw new Error('请输入 HTTP 或 HTTPS 域名，可带端口。请移除路径、账号、查询参数和片段。')
  }
  let url: URL
  try {
    url = new URL(raw.includes('://') ? raw : 'https://' + raw)
  } catch { throw new Error('域名格式不正确，例如 https://files.example.com。') }
  const host = url.hostname
  const invalid = !host.startsWith('[') && host.split('.').some(part =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/' || !host || host.length > 253 || url.port === '0' || invalid || /:\/?$/.test(raw)) {
    throw new Error('域名或端口无效，请检查填写的地址。')
  }
  return url.origin
}

export function normalizedSettings(provider: ProviderKind, input: DomainSettings): DomainSettings {
  if (provider === 'local') throw new Error('本地工作区没有可绑定的对象存储域名。')
  if (input.domains.length > 20) throw new Error('每个桶最多保存 20 个自定义域名。')
  const seen = new Set<string>()
  const domains = input.domains.map(item => {
    const origin = normalizeDomain(item.origin)
    if (seen.has(origin)) throw new Error('已添加该域名，请勿重复添加。')
    if (item.pathStyle && !isS3(provider)) throw new Error('当前服务仅支持绑定到桶的自定义域名。')
    seen.add(origin)
    return { origin, pathStyle: item.pathStyle }
  })
  const preferred = input.preferred ? normalizeDomain(input.preferred) : ''
  if (preferred && !seen.has(preferred)) throw new Error('请从已保存的域名中选择默认访问域名。')
  return { domains, preferred }
}

export function objectAddress(domain: AccessDomain, bucket: string, key: string): string {
  const path = key.split('/').map(part =>
    encodeURIComponent(part).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  ).join('/')
  return domain.origin + '/' + (domain.pathStyle ? bucket + '/' : '') + path
}
