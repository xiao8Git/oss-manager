import { join } from 'node:path'
import { listen, webPort, webRoot } from './http'

listen({
  port: webPort(), root: webRoot(),
  samples: join(__dirname, '../assets/samples'), ui: join(__dirname, 'ui')
}).then(server => {
  console.log('CloudDock  ' + server.url)
  const stop = () => { server.close(); process.exitCode = 0 }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}).catch(e => { console.error(e); process.exitCode = 1 })
