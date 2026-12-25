import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { createReadStream, statSync, existsSync } from 'node:fs'
import { once } from 'node:events'
import { join, resolve, sep, extname } from 'node:path'
import { homedir } from 'node:os'
import { contentType } from 'mime-types'
import type { Method } from '../shared/model'
import { uploadSchema, validate } from './validation'
import { createApp, type AppOptions } from './app'
import { describeError, MB, UserError } from './store'

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void
interface HttpOptions extends AppOptions {
  ui?: string
  port: number
  secret?: string
  development?: (http: Server) => Promise<Middleware>
}
export const webRoot = () => process.env.CLOUDDOCK_HOME || join(homedir(), '.clouddock', 'web')
export const webPort = () => Number(process.env.PORT || 5173)

function parseJSON(value: string) {
  try { return JSON.parse(value) }
  catch { throw new UserError('请求格式不正确。') }
}
async function jsonBody(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 7 * MB) throw new UserError('请求内容过大。')
    parts.push(chunk)
  }
  return parseJSON(Buffer.concat(parts).toString('utf8'))
}

function send(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data))
}
function serveUI(root: string, pathname: string, res: ServerResponse) {
  const path = resolve(join(root, pathname === '/' ? 'index.html' : pathname))
  if (!path.startsWith(resolve(root) + sep) || !existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': contentType(extname(path)) || 'application/octet-stream' })
  createReadStream(path).on('error', () => res.destroy()).pipe(res)
}

export async function listen(options: HttpOptions) {
  if (options.updates && !options.secret) throw new UserError('桌面更新需要经过验证的本机会话。')
  const app = await createApp(options)
  let dev: Middleware | undefined
  let port = options.port
  const http = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (!options.development) {
      res.setHeader('Content-Security-Policy', [
        "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "connect-src 'self'",
        "img-src 'self' blob: data:", "media-src blob: data:", "frame-src blob:", "font-src 'self'",
        "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'"
      ].join('; '))
    }
    try {
      const host = req.headers.host
      const allowed = host === '127.0.0.1:' + port || (!options.secret && host === 'localhost:' + port)
      const origin = req.headers.origin
      const site = req.headers['sec-fetch-site']
      if (!allowed || (origin && origin !== 'http://' + host) ||
          (site && !['same-origin', 'none'].includes(site)) ||
          (options.secret && req.headers['x-clouddock-session'] !== options.secret)) {
        return send(res, 403, { error: '只允许本机应用发起请求。' })
      }
      const pathname = new URL(req.url || '/', 'http://' + host).pathname
      if (pathname.startsWith('/api/')) {
        if (req.method !== 'POST' || req.headers['x-clouddock-client'] !== '1') {
          return send(res, 403, { error: '请求来源无效。' })
        }
        const method = pathname.slice(5)
        if (method !== 'updates' && options.updates?.snapshot().phase === 'installing')
          throw new UserError('即将重启应用以完成更新，请稍后再试。')
        if (method === 'upload') {
          const header = req.headers['x-clouddock-upload']
          if (typeof header !== 'string') throw new UserError('缺少上传信息。')
          const info = validate(uploadSchema, parseJSON(decodeURIComponent(header)))
          if (Number(req.headers['content-length']) !== info.size) throw new UserError('文件大小不一致。')
          req.on('aborted', () => app.transfers.cancel(info.id))
          await app.transfers.upload(info, req)
          return send(res, 200, { ok: true })
        }
        const input = await jsonBody(req)
        const cancel = method === 'list' ? new AbortController() : undefined
        if (cancel) res.once('close', () => { if (!res.writableEnded) cancel.abort() })
        const result = await app.invoke(method as Method, input ?? undefined, cancel?.signal)
        return send(res, 200, { result })
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '无效请求。' })
      if (pathname.startsWith('/download/') && req.method === 'GET') {
        return await app.transfers.serve(pathname.slice(10), res)
      }
      if (dev) return dev(req, res, () => res.writeHead(404).end())
      if (options.ui) return serveUI(options.ui, pathname, res)
      res.writeHead(404).end()
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: describeError(error) })
      else res.destroy()
    }
  })
  http.requestTimeout = 0
  http.headersTimeout = 15000
  if (options.development) dev = await options.development(http)
  http.listen(port, '127.0.0.1')
  await once(http, 'listening')
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('无法启动本地服务。')
  port = address.port
  return {
    url: 'http://127.0.0.1:' + port,
    busy: () => app.transfers.busy(),
    close() { app.close(); http.close(); http.closeAllConnections() }
  }
}
