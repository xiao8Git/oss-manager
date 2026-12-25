import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Args, Method, Result, Preferences } from '../shared/model'
import { atomicJSON } from './disk'
import { Profiles, type Vault } from './profiles'
import { Objects } from './objects'
import { Transfers, type ChooseDestination } from './transfers'
import { schemas, validate } from './validation'
import { UserError } from './store'
import { Acls } from './acls'
import { Policies } from './policies'
import { Updates } from './updates'

export type AppOptions = {
  root: string
  samples: string
  vault?: Vault
  choose?: ChooseDestination
  setDark?: (dark: boolean) => void
  onObjectLink?: (url: string) => void
  updates?: Updates
}
type Handlers = { [K in Method]: (input: Args<K>, signal?: AbortSignal) => Promise<Result<K>> | Result<K> }
export async function createApp(opts: AppOptions) {
  const profiles = new Profiles(opts.root, opts.samples, opts.vault)
  await profiles.load()
  const objects = new Objects(profiles)
  const acls = new Acls(profiles)
  const policies = new Policies(profiles)
  const transfers = new Transfers(profiles, objects, opts.choose)
  const updates = opts.updates || new Updates()
  const uiFile = join(opts.root, 'preferences.json')
  let preferences: Preferences | undefined
  if (opts.choose && existsSync(uiFile)) {
    try {
      preferences = validate(schemas.preferences, JSON.parse(readFileSync(uiFile, 'utf8')))
    } catch {
      profiles.warnings.push('无法读取偏好设置，已使用默认值。')
    }
  }
  const ensureIdle = (id?: string) => {
    if (id && transfers.busy(id)) throw new UserError('当前连接仍有传输任务，请完成或取消后重试。')
  }
  async function link(ref: Args<'address'>, seconds?: number) {
    const url = await objects.link(ref, seconds)
    opts.onObjectLink?.(url)
    return url
  }
  const handlers: Handlers = {
    init: () => ({ profiles: profiles.list(), canRemember: profiles.canRemember, desktop: !!opts.choose,
      warnings: profiles.warnings, preferences, updates: updates.snapshot() }),
    updates: x => updates.run(x, () => transfers.busy()),
    preferences: x => {
      if (!opts.choose) return
      opts.setDark?.(x.dark)
      const saved = new Set(profiles.list().filter(p => p.remembered).map(p => p.id))
      const last = saved.has(x.last.profileId) ? x.last : { profileId: 'local', bucket: 'design-assets', prefix: '' }
      const favorites = x.favorites.filter(f => saved.has(f.profileId))
      const next = { ...x, last, favorites }
      atomicJSON(uiFile, next)
      preferences = next
    },
    test: x => profiles.test(x),
    save: x => { ensureIdle(x.id); return profiles.save(x) },
    forget: x => { ensureIdle(x.id); return profiles.forget(x.id) },
    buckets: x => profiles.buckets(x.profileId),
    setDomains: x => profiles.setDomains(x),
    getAcl: x => acls.read(x),
    setAcl: x => x.scope === 'object' ? objects.writeLocked(x, true, () => acls.apply(x)) : acls.apply(x),
    getPolicy: x => policies.read(x),
    setPolicy: x => policies.apply(x),
    createBucket: x => objects.createBucket(x),
    deleteBucket: x => objects.deleteBucket(x),
    list: (x, signal) => objects.list(x, signal),
    mkdir: x => objects.mkdir(x),
    head: x => objects.head(x),
    setContentType: x => objects.setContentType(x),
    preview: x => objects.preview(x),
    write: x => objects.write(x),
    address: x => link(x),
    sign: x => link(x, x.seconds),
    plan: x => objects.plan(x),
    remove: x => transfers.batch(x, task => objects.remove(x, task)),
    relocate: x => transfers.batch(x, task => objects.relocate(x, task)),
    download: x => transfers.download(x),
    cancel: x => transfers.cancel(x.id),
    jobs: x => transfers.status(x.ids)
  }
  async function invoke<K extends Method>(method: K, value: unknown, signal?: AbortSignal): Promise<Result<K>> {
    if (!Object.hasOwn(handlers, method)) throw new UserError('未知操作。')
    const input = validate(schemas[method], value)
    return await handlers[method](input, signal)
  }
  return {
    invoke, transfers,
    close() { updates.close(); transfers.close(); profiles.close() }
  }
}
export type Application = Awaited<ReturnType<typeof createApp>>
