import { resolve } from 'node:path'
import { createServer } from 'vite'
import { listen, webPort, webRoot } from './http'

async function main() {
  const portArgument = process.argv.indexOf('--port')
  const port = portArgument >= 0 ? Number(process.argv[portArgument + 1]) : webPort()
  const server = await listen({
    port, root: webRoot(), samples: resolve('assets/samples'),
    async development(http) {
      const vite = await createServer({
        server: {
          middlewareMode: true,
          ws: { server: http },
          watch: { ignored: ['**/.tools/**', '**/.test-data/**', '**/.test-results/**', '**/release/**'] },
          fs: { deny: ['.env', '.env.*', '**/.git/**', '**/.tools/**', '**/.test-data/**', '**/.test-results/**', '**/release/**', '*.{crt,pem}'] }
        }
      })
      return vite.middlewares
    }
  })
  console.log('CloudDock 开发模式  ' + server.url)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
