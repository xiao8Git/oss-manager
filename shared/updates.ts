export const repository = 'https://github.com/xiao8Git/oss-manager'
export const releasesPage = repository + '/releases'
export type UpdatePlatform = 'win' | 'mac'
export type UpdateAction = { action: 'check' | 'status' | 'cancel' | 'open' } |
  { action: 'install'; version: string; confirmed: true }
export interface UpdateState {
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'verifying' | 'installing' | 'error'
  current: string
  platform?: UpdatePlatform
  checked?: number
  version?: string
  date?: string
  notes?: string
  size?: number
  received?: number
  message?: string
}

export const stableVersion = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/
export function isNewer(candidate: string, current: string) {
  const base = current.split(/[+-]/, 1)[0]
  if (!stableVersion.test(candidate) || !stableVersion.test(base)) return false
  const installed = base.split('.').map(Number)
  const parts = candidate.split('.').map(Number)
  for (let n = 0; n < parts.length; n++) {
    if (parts[n] !== installed[n]) return parts[n] > installed[n]
  }
  return current.startsWith(base + '-')
}

export function updating(phase: UpdateState['phase']) {
  return phase === 'downloading' || phase === 'verifying' || phase === 'installing'
}
