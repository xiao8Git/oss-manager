import { app, BrowserWindow, dialog, Menu, safeStorage, session, shell } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { listen } from '../server/http'
import type { Vault } from '../server/profiles'
import { installMacMenu } from './mac-menu'
import { updateTarget } from './installer'
import { Updates } from '../server/updates'
import { releasesPage, updating } from '../shared/updates'

let server: Awaited<ReturnType<typeof listen>> | undefined
let win: BrowserWindow | null
let quitting = false
const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const isolated = !app.isPackaged && process.env.CLOUDDOCK_DESKTOP_DATA
if (isolated) app.setPath('userData', isolated)
if (windows) app.setAppUserModelId('io.clouddock.manager')
app.enableSandbox()

function showWindow() {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

async function credentials(): Promise<Vault | undefined> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return
    return {
      seal: text => safeStorage.encryptStringAsync(text),
      open: async buffer => (await safeStorage.decryptStringAsync(buffer)).result
    }
  } catch { return undefined }
}
async function start() {
  if (windows) Menu.setApplicationMenu(null)
  if (mac) installMacMenu(showWindow)
  const secret = randomBytes(32).toString('hex')
  const links = new Set<string>()
  const fingerprint = (href: string) => createHash('sha256').update(href).digest('hex')
  let handedOff = false
  const updates = new Updates({
    openPage: () => shell.openExternal(releasesPage + '/latest'),
    target: app.isPackaged ? updateTarget({
      executable: process.execPath, portable: process.env.PORTABLE_EXECUTABLE_FILE,
      resources: process.resourcesPath, userData: app.getPath('userData'),
      dataOverride: app.commandLine.getSwitchValue('user-data-dir'),
      onInstall() {
        handedOff = true
        app.quit()
      }
    }) : undefined
  })
  server = await listen({
    port: 0, secret, updates, root: join(app.getPath('userData'), 'storage'),
    samples: join(__dirname, '../assets/samples'), ui: join(__dirname, 'ui'),
    vault: await credentials(),
    onObjectLink(url) {
      if (links.size >= 128) links.delete(links.values().next().value!)
      links.add(fingerprint(new URL(url).href))
    },
    setDark(dark) {
      if (windows) win?.setTitleBarOverlay({
        color: dark ? '#192130' : '#ffffff', symbolColor: dark ? '#dae3f4' : '#37435c', height: 57
      })
    },
    async choose(name) {
      if (!win) return
      const result = await dialog.showSaveDialog(win, {
        title: '下载到本机', defaultPath: join(app.getPath('downloads'), name),
        properties: ['showOverwriteConfirmation', 'createDirectory']
      })
      return result.canceled ? undefined : result.filePath
    }
  })
  const origin = server.url
  const partition = session.fromPartition('clouddock-ui', { cache: false })
  partition.setPermissionCheckHandler((_web, permission) => permission === 'clipboard-sanitized-write')
  partition.setPermissionRequestHandler((_web, permission, cb) => cb(permission === 'clipboard-sanitized-write'))
  partition.webRequest.onBeforeSendHeaders((request, done) => {
    if (request.url.startsWith(origin + '/')) request.requestHeaders['X-CloudDock-Session'] = secret
    done({ requestHeaders: request.requestHeaders })
  })
  win = new BrowserWindow({
    width: 1400, height: 888, minWidth: 952, minHeight: 640, show: false, autoHideMenuBar: true,
    title: 'CloudDock · 对象存储管理', backgroundColor: '#ffffff',
    icon: join(__dirname, '../assets/icon.png'),
    ...(windows && { titleBarStyle: 'hidden', titleBarOverlay: { color: '#ffffff', symbolColor: '#37435c', height: 57 } }),
    ...(mac && { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 24 } }),
    webPreferences: {
      ...(mac && { preload: join(__dirname, 'preload.cjs') }),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      devTools: !app.isPackaged, session: partition, spellcheck: false
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Only explicit links issued by this session may leave the sandbox.
    if (URL.canParse(url)) {
      const dest = new URL(url)
      if (['http:', 'https:'].includes(dest.protocol) && !dest.username && !dest.password &&
          links.has(fingerprint(dest.href))) {
        void shell.openExternal(dest.href).catch(() =>
          dialog.showErrorBox('无法打开链接', '请复制链接并在浏览器中打开。'))
      }
    }
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.on('will-attach-webview', e => e.preventDefault())
  win.once('ready-to-show', () => { if (!isolated || !process.env.CLOUDDOCK_HEADLESS) win?.show() })
  win.on('close', e => {
    if (!handedOff && updating(updates.snapshot().phase)) {
      e.preventDefault()
      quitting = false
      showWindow()
      return
    }
    // The renderer owns the queue. Keep it alive when closing the Mac window.
    if (mac && !quitting) {
      e.preventDefault()
      win?.hide()
      return
    }
    if (server?.busy() && win) {
      if (mac) showWindow()
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning', buttons: ['继续传输', '退出'], defaultId: 0, cancelId: 0,
        message: '仍有传输任务，退出将中断正在传输的文件。'
      })
      if (choice === 0) {
        quitting = false
        e.preventDefault()
      }
    }
  })
  win.once('closed', () => {
    // macOS can finish a show/hide animation after teardown. Electron 44's
    // visibility listeners would still query the destroyed native window.
    if (mac && win) {
      for (const event of ['show', 'hide', 'minimize', 'maximize', 'restore']) win.removeAllListeners(event)
    }
    win = null
  })
  await win.loadURL(origin + '/?desktop=' + (windows ? 'win' : mac ? 'mac' : '1'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showWindow)
  if (mac) {
    app.on('activate', showWindow)
    app.on('before-quit', () => { quitting = true })
  }
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => server?.close())
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('CloudDock 启动失败', '请检查本机数据目录权限和系统配置。\n' + (error?.code || error?.name || ''))
    app.quit()
  })
}
