import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { version } from '../package.json'
import { updating, type UpdateAction, type UpdatePlatform, type UpdateState } from '../shared/updates'
import { checkRelease, downloadRelease, type Release, type Request } from './releases'
import { UserError } from './store'

export interface UpdateTarget {
  platform: UpdatePlatform
  directory: string
  // Prepare and verify while the old app can still display any errors.
  prepare: (file: string, version: string, digest: string) => Promise<() => Promise<void>>
}

export class Updates {
  private readonly request: Request
  private readonly target?: UpdateTarget
  private readonly openPage?: () => Promise<void>
  private state: UpdateState
  private release?: Release
  private checking?: Promise<UpdateState>
  private operation?: AbortController

  constructor(options: { request?: Request; target?: UpdateTarget; openPage?: () => Promise<void> } = {}) {
    this.request = options.request || ((url, init) => fetch(url, init))
    this.target = options.target
    this.openPage = options.openPage
    this.state = { phase: 'idle', current: version, platform: this.target?.platform }
  }

  snapshot(): UpdateState { return { ...this.state } }
  close() { this.operation?.abort() }

  async run(action: UpdateAction, busy: () => boolean): Promise<UpdateState> {
    switch (action.action) {
      case 'status': return this.snapshot()
      case 'check':
        if (updating(this.state.phase)) return this.snapshot()
        return this.checking ??= this.check().finally(() => { this.checking = undefined })
      case 'open':
        if (!this.openPage) throw new UserError('请在浏览器中访问正式发布页。')
        await this.openPage()
        return this.snapshot()
      case 'cancel':
        if (this.state.phase === 'downloading') this.operation?.abort()
        return this.snapshot()
      case 'install': {
        if (updating(this.state.phase)) return this.snapshot()
        const release = this.release
        if (!action.confirmed || this.state.phase !== 'available' || !this.target || !release?.files ||
            release.version !== action.version) throw new UserError('更新信息已变化，请重新检查版本。')
        if (busy()) throw new UserError('仍有传输任务，请在完成或取消后更新。')
        const controller = this.operation = new AbortController()
        this.state = { ...this.state, phase: 'downloading', received: 0, message: undefined }
        void this.install(this.target, release.version, release.files, controller, busy)
        return this.snapshot()
      }
    }
  }

  private async check() {
    const controller = this.operation = new AbortController()
    this.release = undefined
    this.state = { phase: 'checking', current: version, platform: this.target?.platform }
    try {
      const result = await checkRelease(this.request, version, this.target?.platform, controller.signal)
      this.release = result
      this.state = {
        ...this.state, phase: result ? 'available' : 'current', checked: Date.now(), version: result?.version,
        date: result?.date, notes: result?.notes, size: result?.files?.installer.size,
        message: result && this.target && !result.files ? '正式版暂未提供适合本机的完整安装包和校验信息。' : undefined
      }
    } catch (e) {
      this.state = { ...this.state, phase: 'error',
        message: e instanceof UserError ? e.message : '无法检查更新，请确认网络能访问 GitHub 后重试。' }
    } finally { this.operation = undefined }
    return this.snapshot()
  }

  private async install(target: UpdateTarget, next: string, files: NonNullable<Release['files']>,
    controller: AbortController, busy: () => boolean) {
    let dir: string | undefined
    let handedOff = false
    try {
      // A sibling directory permits a same-volume replacement and rollback.
      dir = await mkdtemp(join(target.directory, '.clouddock-update-'))
      const file = await downloadRelease(this.request, files, dir, controller.signal, bytes => { this.state.received = bytes })
      controller.signal.throwIfAborted()
      this.state.phase = 'verifying'
      const apply = await target.prepare(file, next, files.installer.sha256)
      controller.signal.throwIfAborted()
      if (busy()) throw new UserError('传输任务尚未完成，已停止更新。请在传输结束后再试。')
      this.state.phase = 'installing'
      await apply()
      handedOff = true
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      const message = controller.signal.aborted ? '已取消下载。' : e instanceof UserError ? e.message :
        code === 'ENOSPC' ? '本机磁盘空间不足，请清理后重试。' :
        ['EROFS', 'EACCES', 'EPERM'].includes(code || '') ? '应用目录不可写，请将应用移到可写目录，或从发布页手动更新。' :
        '无法完成更新，请检查网络或从发布页手动下载。'
      this.state = { ...this.state, phase: 'available', received: undefined, message }
    } finally {
      this.operation = undefined
      if (!handedOff && dir) await rm(dir, { recursive: true, force: true, maxRetries: 4 }).catch(() => {})
    }
  }
}
