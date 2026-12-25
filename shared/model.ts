import type { AclRef, AclChange, AclSnapshot } from './acl'
import type { PolicyEdit, PolicySnapshot } from './policy'
import type { UpdateAction, UpdateState } from './updates'

export const providerIds = ['aliyun', 'tencent', 'huawei', 'jdcloud', 'ctyun', 'aws', 'minio', 's3'] as const
export type Provider = typeof providerIds[number]
export type ProviderKind = Provider | 'local'
export interface Profile {
  id: string
  provider: ProviderKind
  name: string
  region: string
  endpoint: string
  bucket: string
  prefix: string
  pathStyle: boolean
  listV1: boolean
  cname: boolean
  readOnly: boolean
  remembered: boolean
  keyHint: string
  hasToken: boolean
}
export interface ConnectionInput extends Omit<Profile, 'id' | 'keyHint' | 'hasToken' | 'provider'> {
  id?: string
  provider: Provider
  accessKey: string
  secretKey: string
  token: string
  keepCredentials?: boolean
}
export interface Bucket {
  name: string
  region: string
  created?: string
  access?: DomainSettings
}
export type AccessDomain = { origin: string; pathStyle: boolean }
export type DomainSettings = { domains: AccessDomain[]; preferred: string }
export interface LocationRef {
  profileId: string
  bucket: string
}
export interface Place extends LocationRef {
  prefix: string
}
export interface ItemRef extends LocationRef {
  key: string
}
export interface ObjectItem {
  key: string
  folder: boolean
  size: number
  modified?: string
  etag?: string
  storageClass?: string
}
export interface Details extends ObjectItem {
  contentType: string
  headers?: Record<string, string>
  metadata?: Record<string, string>
  metadataPrefix?: string
}
export interface ObjectDetails extends Details {
  revision: string
  suggestedType?: string
  contentTypeLocked?: string
}
export interface Page {
  objects: ObjectItem[]
  next?: string
}
export type Listing = Place & {
  search?: string
  cursor?: string
  limit?: number
  recursive?: boolean
  foldersFirst?: boolean
}
export type Picked = LocationRef & { keys: string[] }
export type Relocation = Picked & { dest: Place; fromPrefix: string; move: boolean; rename?: string; taskId?: string }
export type Plan = { count: number; bytes: number }
export type Mutation = Plan & { failed: { key: string; message: string }[]; stopped?: boolean; removed?: number }
export type Job = {
  id: string; loaded: number; total: number; state: 'running' | 'done' | 'failed' | 'cancelled'; error?: string
  phase?: 'listing' | 'copy' | 'remove' | 'cleanup'; key?: string
}
export type Download = Picked & { id: string; prefix: string }
export type Upload = ItemRef & { id: string; size: number; contentType: string; overwrite?: boolean }
export type Preview = { type: 'text' | 'image' | 'audio' | 'video' | 'pdf'; content: string; mime: string; truncated: boolean; etag?: string }
export type Settings = {
  autoUpdate?: boolean
  skippedVersion?: string
  lastVersion?: string
  theme: 'light' | 'dark' | 'system'
  compact: boolean
  parallel: number
  page: number
  view: 'grid' | 'list'
}
export type Preferences = { last: Place; favorites: Place[]; settings: Settings }
export type Startup = {
  profiles: Profile[]; canRemember: boolean; desktop: boolean; warnings: string[]
  preferences?: Preferences; updates: UpdateState
}
export interface Actions {
  init: [undefined, Startup]
  updates: [UpdateAction, UpdateState]
  preferences: [Preferences & { dark: boolean }, void]
  test: [ConnectionInput, { count: number }]
  save: [ConnectionInput, Profile]
  forget: [{ id: string }, void]
  buckets: [{ profileId: string }, Bucket[]]
  setDomains: [LocationRef & DomainSettings, DomainSettings]
  getAcl: [AclRef, AclSnapshot]
  setAcl: [AclRef & { change: AclChange; revision: string; confirmed: true; confirmName?: string }, { state?: AclSnapshot; warning?: string }]
  getPolicy: [LocationRef, PolicySnapshot]
  setPolicy: [LocationRef & PolicyEdit & { revision: string; confirmed: true; confirmName: string }, { state?: PolicySnapshot; warning?: string }]
  createBucket: [LocationRef, Bucket]
  deleteBucket: [LocationRef, void]
  list: [Listing, Page]
  mkdir: [ItemRef, void]
  head: [ItemRef, ObjectDetails]
  setContentType: [ItemRef & { contentType: string; revision: string; confirmed: true }, { file?: ObjectDetails; warning?: string }]
  preview: [ItemRef, Preview]
  write: [ItemRef & { text: string; etag?: string }, void]
  address: [ItemRef & { origin?: string }, string]
  sign: [ItemRef & { seconds: number; origin?: string }, string]
  plan: [Picked, Plan & { revision: string }]
  remove: [Picked & { revision: string; taskId?: string }, Mutation]
  relocate: [Relocation, Mutation]
  download: [Download, { url?: string; cancelled?: boolean }]
  jobs: [{ ids: string[] }, Job[]]
  cancel: [{ id: string }, void]
}
export type Method = keyof Actions
export type Args<K extends Method> = Actions[K][0]
export type Result<K extends Method> = Actions[K][1]

export const localId = 'local'
export const pageSize = 100
export const leaf = (key: string) => key.replace(/\/$/, '').split('/').at(-1) || key
export const parentOf = (key: string) => {
  const path = key.replace(/\/$/, '')
  return path.slice(0, path.lastIndexOf('/') + 1)
}
export function folder(key: string): ObjectItem {
  return { key, size: 0, folder: true }
}
export function formatSize(bytes: number) {
  if (!bytes) return '0 B'
  const i = Math.min(5, Math.floor(Math.log(bytes) / Math.log(1024)))
  return Number((bytes / 1024 ** i).toFixed(i ? 2 : 0)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB', 'PB'][i]
}
export function formatTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—'
  const d = new Date(value)
  const pad = (x: number) => String(x).padStart(2, '0')
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-') + ' ' + [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join(':')
}
