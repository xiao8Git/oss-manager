import type { ProviderKind } from './model'
import { readDocument, record } from './permission-json'

export type PolicySnapshot = { text: string | null; revision: string; locked?: string }
export type PolicyEdit = { operation: 'put'; text: string } | { operation: 'delete' }

export function policySkeleton(provider: ProviderKind) {
  const version = provider === 'tencent' ? { version: '2.0' } : provider === 'huawei' ? {} :
    { Version: provider === 'aliyun' ? '1' : '2012-10-17' }
  return JSON.stringify({ ...version, Statement: [] }, null, 2)
}

function strings(v: unknown, label: string): string[] {
  const list = Array.isArray(v) ? v : [v]
  if (!list.length || list.some(s => typeof s !== 'string' || !s.trim())) throw new Error(label + ' 需要非空字符串或字符串数组。')
  return list
}

function resourceBucket(value: string, provider: ProviderKind) {
  const match = /^(?:arn:[^:]+:s3:::|acs:oss:[^:]*:[^:]*:|qcs::cos:[^:]*:[^:]*:)([^/]+)/.exec(value)
  if (match) return match[1]
  if (provider === 'huawei' && !value.includes(':')) return value.split('/')[0]
}

// Only inspect the common policy structure. Retain conditions and extensions
// unmodified. The service evaluates the effective permissions and its dialect.
export function parsePolicy(text: string, provider: ProviderKind, bucket: string) {
  const document = readDocument(text)
  if ('Grants' in document || 'ACL' in document || 'Owner' in document)
    throw new Error('这是 ACL 内容，请在“桶 ACL”中编辑。')
  function field(obj: Record<string, unknown>, name: string) {
    const lower = name.toLowerCase()
    if (provider !== 'tencent' || !(lower in obj)) return obj[name]
    if (name in obj) throw new Error('不要同时指定 ' + name + ' 和 ' + lower + '。')
    return obj[lower]
  }
  const statement = field(document, 'Statement')
  const list = Array.isArray(statement) ? statement : statement ? [statement] : []
  if (!list.length) throw new Error('Statement 至少需要一条策略声明。清空输入不会删除桶策略。')
  const version = field(document, 'Version')
  if (version !== undefined && typeof version !== 'string') throw new Error('版本号必须为字符串。')
  let deny = 0
  let broad = 0
  for (const [i, value] of list.entries()) {
    const prefix = '第 ' + (i + 1) + ' 条声明的 '
    const entry = record(value, '第 ' + (i + 1) + ' 条声明')
    const effect = field(entry, 'Effect')
    const allowed = effect === 'Allow' || (provider === 'tencent' && effect === 'allow')
    if (effect === 'Deny' || (provider === 'tencent' && effect === 'deny')) deny++
    else if (!allowed) throw new Error(prefix + 'Effect 需要填写 Allow 或 Deny。')
    function pair(name: string) {
      const direct = field(entry, name), inverse = field(entry, 'Not' + name)
      if ((direct === undefined) === (inverse === undefined)) throw new Error(prefix + name + ' 和 Not' + name + ' 需要且只能填写一个。')
      return direct === undefined ? inverse : direct
    }
    const who = pair('Principal')
    const parts = who && typeof who === 'object' && !Array.isArray(who) ? Object.values(who) : [who]
    if (!parts.length) throw new Error(prefix + 'Principal 不能为空。')
    const principals = parts.flatMap(p => strings(p, prefix + 'Principal'))
    if (allowed && (field(entry, 'NotPrincipal') !== undefined ||
      principals.some(id => id.includes('*') || id.includes('anyone:anyone')))) broad++
    strings(pair('Action'), prefix + 'Action')
    for (const resource of strings(pair('Resource'), prefix + 'Resource')) {
      const name = resourceBucket(resource, provider)
      if (name && name !== bucket && !/[*?$]/.test(name)) throw new Error(prefix + 'Resource 指向其他桶，请核对桶名。')
    }
    const condition = field(entry, 'Condition')
    if (condition !== undefined) record(condition, prefix + 'Condition')
    if (provider === 'tencent' && new TextEncoder().encode(JSON.stringify(entry)).length > 4095)
      throw new Error('第 ' + (i + 1) + ' 条声明超出腾讯云单条 4095 字节的限制。')
  }
  const compact = JSON.stringify(document)
  const bytes = new TextEncoder().encode(compact).length
  if (provider === 'aws' && bytes > 20 * 1024) throw new Error('桶策略超过 AWS S3 的 20 KB 限制。')
  return { compact, bytes, count: list.length, deny, broad }
}

// Ignore whitespace and key order, preserving arrays and every field value.
export function policyKey(text: string | null) {
  if (text === null) return null
  return JSON.stringify(JSON.parse(text, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value))
}
