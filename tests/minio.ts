import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { draft } from '../shared/providers'

const exe = process.env.MINIO_EXE || resolve('.tools', process.platform === 'win32' ? 'minio.exe' : 'minio')
export const hasMinio = existsSync(exe)
export async function minio(options: { virtualHost?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'clouddock-minio-'))
  const accessKey = 'local-test-' + randomBytes(4).toString('hex')
  const secretKey = randomBytes(20).toString('hex')
  const portServer = createServer()
  portServer.listen(0, '127.0.0.1')
  await once(portServer, 'listening')
  const addr = portServer.address()
  if (!addr || typeof addr === 'string') throw new Error('No port')
  const host = '127.0.0.1:' + addr.port
  await new Promise<void>(done => portServer.close(() => done()))
  const proc = spawn(exe, ['server', '--address', host, '--quiet', dir], {
    windowsHide: true, env: {
      ...process.env, MINIO_BROWSER: 'off', MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secretKey, MINIO_UPDATE: 'off',
      ...(options.virtualHost && { MINIO_DOMAIN: 'localhost', MINIO_PUBLIC_IPS: '127.0.0.1' })
    }
  })
  let log = ''
  proc.stderr.on('data', data => { log += data })
  proc.stdout.on('data', data => { log += data })
  const endpoint = 'http://' + host
  async function close() {
    if (proc.exitCode == null && proc.signalCode == null) {
      const exited = once(proc, 'exit')
      proc.kill()
      await exited
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 })
  }
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode != null) break
    const r = await fetch(endpoint + '/minio/health/ready', { signal: AbortSignal.timeout(1200) }).catch(() => null)
    if (r?.ok) return { close, config: { ...draft('minio'), name: 'MinIO 集成测试', accessKey, secretKey, endpoint } }
    await delay(150)
  }
  await close()
  throw new Error('MinIO 启动失败 ' + log)
}
