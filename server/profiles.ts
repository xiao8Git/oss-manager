import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { localId, type ConnectionInput, type Profile, type LocationRef, type Bucket, type DomainSettings } from '../shared/model'
import { normalizedSettings } from '../shared/domains'
import { providers } from '../shared/providers'
import { UserError, type Store } from './store'
import { LocalStore } from './providers/local'
import { S3Store } from './providers/s3'
import { AliyunStore } from './providers/aliyun'
import { TencentStore } from './providers/tencent'
import { HuaweiStore } from './providers/huawei'
import { atomicJSON } from './disk'
import { savedDomains, schemas, validate } from './validation'

export interface Vault {
  seal(text: string): Promise<Buffer>
  open(data: Buffer): Promise<string>
}
type Session = {
  profile: Profile; store: Store; credentials?: ConnectionInput
  access: Map<string, DomainSettings>
}
type Saved = { id: string; sealed: string }
const localProfile: Profile = {
  id: localId, name: '本地工作区', provider: 'local', region: '本机', endpoint: '', bucket: '', prefix: '',
  pathStyle: false, listV1: false, cname: false, readOnly: false, remembered: true, keyHint: '', hasToken: false
}
function connect(input: ConnectionInput): Session {
  const { accessKey, secretKey: _, token, keepCredentials: __, ...publicFields } = input
  const id = input.id || randomUUID()
  const profile: Profile = {
    ...publicFields, id, hasToken: !!token,
    keyHint: accessKey.length > 8 ? accessKey.slice(0, 3) + '••••' + accessKey.slice(-4) : '••••'
  }
  let store: Store
  switch (input.provider) {
    case 'aliyun': store = new AliyunStore(input); break
    case 'tencent': store = new TencentStore(input); break
    case 'huawei': store = new HuaweiStore(input); break
    default: store = new S3Store(input)
  }
  return { profile, store, credentials: { ...input, id, keepCredentials: false }, access: new Map() }
}

function normalize(input: ConnectionInput, previous?: Session): ConnectionInput {
  const c = { ...input }
  const spec = providers[c.provider]
  c.name ||= spec.name + ' ' + spec.product
  if (c.provider === 'aliyun') c.region = c.region.replace(/^oss-/, '')
  if (c.endpoint) {
    let url: URL
    try { url = new URL(c.endpoint.includes('://') ? c.endpoint : 'https://' + c.endpoint) }
    catch { throw new UserError('Endpoint 格式不正确。') }
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new UserError('Endpoint 仅允许 HTTP(S) 协议、主机名和端口，请移除路径、账号或查询参数。')
    }
    c.endpoint = url.origin
  }
  if (c.provider === 's3' && !c.endpoint) throw new UserError('请填写 S3 服务的 Endpoint。')
  if (c.provider === 'minio' && !c.endpoint) c.endpoint = spec.endpoint(c.region)
  if (c.provider !== 'aliyun' && c.provider !== 'tencent') c.cname = false
  if (c.cname && (!c.endpoint || !c.bucket)) throw new UserError('使用 CNAME 时必须同时指定 Endpoint 和存储桶。')
  if (c.prefix && !c.bucket) throw new UserError('请先指定存储桶，再设置起始目录。')
  if (c.provider === 'tencent' && c.bucket && !/-\d+$/.test(c.bucket)) throw new UserError('腾讯云桶名需包含 APPID。')
  if (c.keepCredentials) {
    const old = previous?.credentials
    if (!old || c.provider !== old.provider || c.endpoint !== old.endpoint || c.region !== old.region || c.cname !== old.cname) {
      throw new UserError('服务商、地域或访问地址已改变，请重新输入密钥。')
    }
    c.accessKey = old.accessKey
    c.secretKey = old.secretKey
    c.token = old.token
  }
  if (!c.accessKey || !c.secretKey) throw new UserError('请填写访问密钥 ID 和密钥。')
  if (/[\r\n\0]/.test(c.accessKey + c.secretKey + c.token)) throw new UserError('凭证中不能包含换行或空字符。')
  return c
}

async function enumerate({ profile: p, store }: Session, probe = false): Promise<Bucket[]> {
  if (!p.bucket) return store.buckets()
  if (probe) await store.list(p.bucket, { prefix: p.prefix, recursive: false, limit: 1 })
  return [{ name: p.bucket, region: p.region }]
}

export class Profiles {
  readonly warnings: string[] = []
  private live = new Map<string, Session>()
  private saved: Saved[] = []
  private file: string
  private updating = false
  constructor(root: string, samples: string, private vault?: Vault) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.file = join(root, 'connections.json')
    this.live.set(localId, { profile: localProfile, store: new LocalStore(join(root, 'objects'), samples), access: new Map() })
  }
  async load() {
    if (!this.vault || !existsSync(this.file)) return
    try {
      const records = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!Array.isArray(records)) throw new Error()
      this.saved = records
    } catch {
      this.vault = undefined
      this.warnings.push('无法读取连接配置，已暂停保存新凭证，以免覆盖原文件。')
      return
    }
    for (const item of this.saved) {
      try {
        const record = JSON.parse(await this.vault.open(Buffer.from(item.sealed, 'base64')))
        const input = validate(schemas.save, record)
        if (!input.id || input.id !== item.id) throw new Error()
        const session = connect(normalize(input))
        try {
          for (const rule of savedDomains.parse(record.accessDomains ?? [])) {
            if (!input.bucket || input.bucket === rule.bucket) {
              session.access.set(rule.bucket, normalizedSettings(input.provider, rule))
            }
          }
        } catch {
          this.warnings.push('部分自定义域名配置无效，请在存储桶中重新设置。')
        }
        this.live.set(item.id, session)
      } catch {
        this.warnings.push('有一条已保存的连接无法解密，请使用原系统用户登录。')
      }
    }
  }
  list() { return [...this.live.values()].map(x => x.profile) }
  get canRemember() { return !!this.vault }
  session(id: string) {
    const session = this.live.get(id)
    if (!session) throw new UserError('连接不存在或会话已结束，请重新连接。')
    return session
  }
  access(ref: LocationRef, key?: string) {
    const { store, profile } = this.session(ref.profileId)
    if (profile.bucket && (ref.bucket !== profile.bucket || (key != null && !key.startsWith(profile.prefix)))) {
      throw new UserError('路径超出此连接设定的存储桶或起始目录。')
    }
    return store
  }
  writable(ref: LocationRef, key?: string) {
    if (this.session(ref.profileId).profile.readOnly) throw new UserError('此连接已开启只读模式，无法修改存储桶或对象。')
    return this.access(ref, key)
  }
  async buckets(id: string) {
    const session = this.session(id)
    const buckets = await enumerate(session)
    return buckets.map(b => {
      const access = session.access.get(b.name)
      return access ? { ...b, access } : b
    })
  }
  domain(ref: LocationRef & { origin?: string }) {
    const settings = this.session(ref.profileId).access.get(ref.bucket)
    const origin = ref.origin ?? settings?.preferred
    if (!origin) return
    const entry = settings?.domains.find(x => x.origin === origin)
    if (!entry) throw new UserError('该域名未配置在当前桶上，请刷新后重新选择。')
    return entry
  }
  async setDomains(ref: LocationRef & DomainSettings) {
    if (this.updating) throw new UserError('另一项连接操作正在进行中。')
    this.access(ref)
    const current = this.session(ref.profileId)
    let settings: DomainSettings
    try { settings = normalizedSettings(current.profile.provider, ref) }
    catch (e) { throw new UserError((e as Error).message) }
    const access = new Map(current.access)
    if (settings.domains.length) access.set(ref.bucket, settings)
    else access.delete(ref.bucket)
    // This is local metadata only. Never reconnect, probe a URL or change the
    // management client when setting up a link domain, even in read-only mode.
    this.updating = true
    try {
      if (current.profile.remembered) await this.persistSession({ ...current, access })
      current.access = access
      return settings
    } finally { this.updating = false }
  }
  private async verify(input: ConnectionInput) {
    const c = normalize(input, input.id ? this.session(input.id) : undefined)
    const session = connect(c)
    let timeout: NodeJS.Timeout | undefined
    try {
      const buckets = await Promise.race([
        enumerate(session, true),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new UserError('连接测试超时，请检查 Endpoint、地域和网络。')), 20000)
        })
      ])
      return { session, count: buckets.length }
    } catch (e) {
      session.store.close?.()
      throw e
    } finally {
      clearTimeout(timeout)
    }
  }
  async test(input: ConnectionInput) {
    const { session, count } = await this.verify(input)
    session.store.close?.()
    return { count }
  }
  private persist(id: string, sealed?: string) {
    const items = this.saved.filter(x => x.id !== id)
    if (sealed) items.push({ id, sealed })
    if (sealed || items.length !== this.saved.length) atomicJSON(this.file, items)
    this.saved = items
  }
  private async persistSession(session: Session) {
    const { id, remembered } = session.profile
    try {
      const accessDomains = [...session.access].map(([bucket, settings]) => ({ bucket, ...settings }))
      const data = remembered ? await this.vault!.seal(JSON.stringify({ ...session.credentials, accessDomains })) : undefined
      this.persist(id, data?.toString('base64'))
    } catch {
      throw new UserError('无法安全保存连接。请检查系统凭证服务和数据目录权限。')
    }
  }
  async save(input: ConnectionInput) {
    if (this.updating) throw new UserError('另一项连接操作正在进行中。')
    if (input.remembered && !this.vault) throw new UserError('当前系统没有可用的凭证保护服务，请取消记住密钥。')
    this.updating = true
    try {
      const { session } = await this.verify(input)
      const id = session.profile.id
      const previous = this.live.get(id)
      if (previous && previous.profile.provider === session.profile.provider &&
          previous.profile.endpoint === session.profile.endpoint && previous.profile.cname === session.profile.cname) {
        for (const [bucket, access] of previous.access) {
          if (!session.profile.bucket || session.profile.bucket === bucket) session.access.set(bucket, access)
        }
      }
      try {
        await this.persistSession(session)
      } catch (e) {
        session.store.close?.()
        throw e
      }
      this.live.get(id)?.store.close?.()
      this.live.set(id, session)
      return session.profile
    } finally {
      this.updating = false
    }
  }
  forget(id: string) {
    if (this.updating || id === localId) throw new UserError('当前无法移除此连接。')
    this.persist(id)
    this.live.get(id)?.store.close?.()
    this.live.delete(id)
  }
  close() { for (const s of this.live.values()) s.store.close?.() }
}
