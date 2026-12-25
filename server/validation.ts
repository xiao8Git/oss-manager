import { z } from 'zod'
import { providerIds, type Actions, type Method, type Upload } from '../shared/model'
import { UserError } from './store'
import { aclModes, permissions } from '../shared/acl'
import { validContentType } from '../shared/content-type'
import { stableVersion } from '../shared/updates'

const plain = z.string().max(1024).refine(v => !/[\x00-\x1f\x7f]/.test(v))
const id = z.string().regex(/^(?:local|[\da-f-]{36})$/i)
const task = z.string().uuid()
const bucket = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
const path = plain.refine(v => !v.startsWith('/') && !v.includes('\\') && !v.split('/').some(x => x === '.' || x === '..') && Buffer.byteLength(v) <= 1024)
const key = path.refine(v => !!v)
const prefix = path.refine(v => !v || v.endsWith('/'))
const base = z.object({ profileId: id, bucket })
const place = base.extend({ prefix })
const item = base.extend({ key })
const aclBucket = base.extend({ scope: z.literal('bucket') }).strict()
const policyUpdate = base.extend({
  confirmed: z.literal(true), confirmName: bucket, revision: z.string().regex(/^[a-f0-9]{64}$/)
}).strict()
const aclObject = item.extend({ scope: z.literal('object'), key: key.refine(v => !v.endsWith('/')) }).strict()
const aclUpdate = {
  confirmed: z.literal(true), confirmName: bucket.optional(), revision: z.string().regex(/^[a-f0-9]{64}$/),
  change: z.object({
    mode: z.enum(aclModes), delivered: z.boolean().optional(),
    grants: z.array(z.object({
      kind: z.enum(['user', 'group']), id: plain.min(1).max(256), permission: z.enum(permissions),
      delivered: z.boolean().optional()
    }).strict()).max(100).optional()
  }).strict()
}
const picked = base.extend({ keys: z.array(key).min(1).max(1000) })
const login = z.object({
  id: z.string().uuid().optional(), provider: z.enum(providerIds),
  name: z.string().trim().max(64), region: z.string().trim().regex(/^[a-zA-Z0-9-]{1,64}$/),
  endpoint: z.string().trim().max(512),
  bucket: z.union([bucket, z.literal('')]), prefix,
  accessKey: z.string().trim().max(512), secretKey: z.string().trim().max(4096), token: z.string().trim().max(32768),
  pathStyle: z.boolean(), listV1: z.boolean(), cname: z.boolean(), remembered: z.boolean(),
  readOnly: z.boolean().default(false), keepCredentials: z.boolean().optional()
})
const origin = z.string().trim().max(512)
const domainFields = {
  domains: z.array(z.object({ origin: origin.min(1), pathStyle: z.boolean() })).max(20),
  preferred: origin
}
export const savedDomains = z.array(z.object({ bucket, ...domainFields }))
export const schemas: { [K in Method]: z.ZodType<Actions[K][0]> } = {
  init: z.undefined(),
  updates: z.union([
    z.object({ action: z.enum(['check', 'status', 'cancel', 'open']) }).strict(),
    z.object({ action: z.literal('install'), version: z.string().regex(stableVersion), confirmed: z.literal(true) }).strict()
  ]),
  preferences: z.object({
    dark: z.boolean(), last: place.extend({ bucket: z.union([bucket, z.literal('')]) }), favorites: z.array(place).max(2000),
    settings: z.object({
      autoUpdate: z.boolean().optional(), skippedVersion: z.string().regex(stableVersion).optional(),
      lastVersion: z.string().regex(stableVersion).optional(),
      theme: z.enum(['light', 'dark', 'system']), compact: z.boolean(), parallel: z.number().int().min(1).max(5),
      page: z.number().int().min(1).max(1000), view: z.enum(['grid', 'list'])
    })
  }),
  test: login, save: login, forget: z.object({ id: z.string().uuid() }),
  buckets: z.object({ profileId: id }), createBucket: base, deleteBucket: base,
  setDomains: base.extend(domainFields),
  getAcl: z.discriminatedUnion('scope', [aclBucket, aclObject]),
  setAcl: z.discriminatedUnion('scope', [aclBucket.extend(aclUpdate), aclObject.extend(aclUpdate)]),
  getPolicy: base.strict(),
  setPolicy: z.discriminatedUnion('operation', [
    policyUpdate.extend({ operation: z.literal('put'), text: z.string().min(1).max(131072) }),
    policyUpdate.extend({ operation: z.literal('delete') })
  ]),
  list: place.extend({
    cursor: z.string().max(32768).optional(), limit: z.number().int().min(1).max(1000).optional(),
    search: plain.optional(), recursive: z.boolean().optional(), foldersFirst: z.boolean().optional()
  }),
  mkdir: item, head: item, preview: item, write: item.extend({ text: z.string().max(1048576), etag: plain.optional() }),
  setContentType: item.extend({
    key: key.refine(value => !value.endsWith('/')), contentType: z.string().refine(validContentType),
    revision: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true)
  }).strict(),
  address: item.extend({ origin: origin.optional() }),
  sign: item.extend({ seconds: z.number().int().min(60).max(604800), origin: origin.optional() }),
  plan: picked, remove: picked.extend({ revision: z.string().length(64), taskId: task.optional() }),
  relocate: picked.extend({ dest: place, fromPrefix: prefix, move: z.boolean(), rename: key.optional(), taskId: task.optional() }),
  download: picked.extend({ prefix, id: task }),
  jobs: z.object({ ids: z.array(task).max(200) }), cancel: z.object({ id: task })
}
export const uploadSchema: z.ZodType<Upload> = item.extend({
  id: task, size: z.number().int().nonnegative(), contentType: z.string().max(256), overwrite: z.boolean().optional()
})

export function validate<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw)
  if (r.success) return r.data
  const name = String(r.error.issues[0].path[0] || '')
  if (schema === schemas.updates) throw new UserError('更新请求无效，请重新检查版本。')
  if (schema === schemas.setContentType) {
    if (name === 'contentType') throw new UserError('请输入有效的内容类型，例如 application/json。')
    if (name === 'confirmed') throw new UserError('请确认修改内容类型。')
    if (name === 'revision') throw new UserError('缺少有效的对象版本，请刷新后重试。')
  }
  if (['key', 'keys', 'rename', 'prefix', 'fromPrefix', 'dest'].includes(name))
    throw new UserError('对象路径无效。请检查路径长度、目录分隔符和相对路径。')
  if (name === 'bucket') throw new UserError('桶名称无效，请填写纯桶名，不要包含协议或目录。')
  if (name === 'region') throw new UserError('请输入有效的地域代码，例如 cn-hangzhou。')
  if (name === 'name') throw new UserError('连接名称最长为 64 个字符。')
  if (name === 'confirmed' || name === 'confirmName') throw new UserError('请确认 ACL 变更后再提交。')
  if (name === 'scope' || name === 'change') throw new UserError('ACL 目标或授权条目无效，请检查后重试。')
  if (['origin', 'domains', 'preferred'].includes(name)) throw new UserError('请检查域名格式，每个存储桶最多保存 20 个域名。')
  throw new UserError('参数无效，请检查填写的内容后重试。')
}

export function validateKey(value: string) { return validate(key, value) }
export function validateBucketName(value: string, tencent = false) {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value) || /\.\.|\.-|-\.|^\d+\.\d+\.\d+\.\d+$/.test(value)) {
    throw new UserError('桶名须为 3 至 63 个字符，可用小写字母、数字、短横线或点，并以字母或数字开头和结尾。')
  }
  if (tencent && !/-\d+$/.test(value)) throw new UserError('腾讯云桶名需包含 APPID，例如 example-1250000000。')
}
