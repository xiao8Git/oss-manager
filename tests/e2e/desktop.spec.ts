import { test as base, expect, type Page } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { hasMinio, minio } from '../minio'
import { S3Store } from '../../server/providers/s3'

const mac = process.platform === 'darwin'
const packaged = process.env.CLOUDDOCK_PACKAGED === '1'
type Desktop = { root: string; launch: () => Promise<{ app: ElectronApplication; page: Page }> }

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({}, use) => {
    test.skip(!mac && process.platform !== 'win32')
    // Packaged Electron resolves the macOS /var → /private/var symlink.
    const root = await mkdtemp(join(await realpath(tmpdir()), 'clouddock-desktop-'))
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) if (value && key !== 'ELECTRON_RUN_AS_NODE') env[key] = value
    const executable = mac ? 'release/mac-universal/CloudDock.app/Contents/MacOS/CloudDock' : 'release/win-unpacked/CloudDock.exe'
    const args = packaged ? ['--user-data-dir=' + root] : [resolve('.')]
    // Use Chromium's test keychain, never the developer's login keychain.
    if (mac) args.unshift('--use-mock-keychain')
    let app: ElectronApplication | undefined
    async function launch() {
      await app?.close()
      app = await electron.launch({
        executablePath: packaged ? resolve(executable) : require('electron') as string,
        args, env: { ...env, CLOUDDOCK_DESKTOP_DATA: root, CLOUDDOCK_HEADLESS: '1' }, timeout: 22000
      })
      expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(packaged)
      expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(root)
      // Desktop tests never contact GitHub, even during a long-running session.
      await app.evaluate(({ app }) => {
        const fetch = globalThis.fetch
        globalThis.fetch = (url, options) => String(url) === 'https://api.github.com/repos/xiao8Git/oss-manager/releases/latest'
          ? Promise.resolve(Response.json({ tag_name: 'v' + app.getVersion(), draft: false, prerelease: false, assets: [] }))
          : fetch(url, options)
      })
      const page = await app.firstWindow()
      page.on('pageerror', err => console.error(err.message))
      await expect(page.locator('.topbar')).toBeVisible()
      return { app, page }
    }
    try { await use({ root, launch }) }
    finally {
      await app?.close()
      await rm(root, { recursive: true, force: true, maxRetries: 6 })
    }
  }
})

test('桌面 · 本地工作区、保存文件及会话隔离', async ({ desktop }) => {
  const { app, page } = await desktop.launch()
  await expect(page.locator('html')).toHaveAttribute('data-platform', mac ? 'mac' : 'win')
  const savedPath = join(desktop.root, '示例 文档.md')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, savedPath)
  await page.getByRole('button', { name: '下载 README.md', exact: true }).click()
  await expect.poll(() => readFile(savedPath, 'utf8').catch(() => '')).toContain('CloudDock')
  // A different local client must not be able to use the desktop process' API.
  expect((await fetch(page.url())).status).toBe(403)
})

test('macOS · 文件快捷键、关闭窗口和从 Dock 恢复', async ({ desktop }) => {
  test.skip(!mac)
  const { app, page } = await desktop.launch()
  await expect(page.locator('.file-row')).toHaveCount(9)
  await page.keyboard.press('Meta+l')
  await expect(page.getByLabel('编辑路径')).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+a')
  await expect(page.locator('.file-row.selected')).toHaveCount(9)
  await page.keyboard.press('Escape')
  await page.getByLabel('选择 产品设计', { exact: true }).check()
  await page.keyboard.press('Meta+ArrowDown')
  await expect(page.getByTitle('品牌配色.json', { exact: true })).toBeVisible()
  await page.keyboard.press('Meta+ArrowUp')
  await page.getByLabel('选择 README.md', { exact: true }).check()
  await page.keyboard.press('Enter')
  await expect(page.getByPlaceholder('请输入名称')).toHaveValue('README.md')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Backspace')
  await expect(page.getByRole('button', { name: '确认删除' })).toBeVisible()
  await page.keyboard.press('Escape')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(false)
  await app.evaluate(({ app }) => app.emit('activate'))
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(true)
  await expect(page.getByLabel('选择 README.md', { exact: true })).toBeChecked()
  await page.keyboard.press('Meta+r')
  await expect(page.locator('.file-row.selected')).toHaveCount(0)
  await expect(page.locator('.file-row')).toHaveCount(9)
})

test('macOS · 原生菜单和最小窗口布局', async ({ desktop }) => {
  test.skip(!mac)
  const { app, page } = await desktop.launch()
  const { lights, width } = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const [width, height] = win.getMinimumSize()
    win.setSize(width, height)
    return { lights: win.getWindowButtonPosition(), width }
  })
  expect(lights).toEqual({ x: 18, y: 24 })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
  expect((await page.locator('.wordmark img').boundingBox())!.x).toBeGreaterThan(80)
  expect(await page.locator('.topbar').evaluate(bar => bar.scrollWidth <= bar.clientWidth)).toBe(true)
  const menu = (id: string) => app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById(id)!
    item.click()
    return item.accelerator
  }, id)
  expect(await menu('settings')).toBe('Command+,')
  await expect(page.getByRole('dialog', { name: '偏好设置' })).toBeVisible()
  await page.getByText('完成', { exact: true }).click()
  await menu('updates')
  await expect(page.getByRole('dialog', { name: '检查更新' })).toContainText('当前没有更新的正式版')
  await page.keyboard.press('Escape')
  expect(await menu('connection')).toBe('Command+N')
  await expect(page.getByRole('dialog', { name: '新建连接' })).toBeVisible()
  await page.keyboard.press('Escape')
  await menu('help')
  await expect(page.getByRole('dialog', { name: '使用帮助' })).toContainText('⌘⌫')
})

test('macOS · 传输时取消退出，隐藏窗口后仍能完成下载', async ({ desktop }) => {
  test.skip(!mac)
  const { app, page } = await desktop.launch()
  const file = join(desktop.root, 'background.md')
  const pending = await app.evaluateHandle(({ dialog }, filePath) => {
    const state: { save?: () => void; warnings: number } = { warnings: 0 }
    dialog.showSaveDialog = () => new Promise(resolve => {
      state.save = () => resolve({ canceled: false, filePath })
    })
    dialog.showMessageBoxSync = () => state.warnings++ === 0 ? 0 : 1
    return state
  }, file)
  await page.getByRole('button', { name: '下载 README.md', exact: true }).click()
  await expect.poll(() => pending.evaluate(s => !!s.save)).toBe(true)
  const hide = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  await hide()
  await expect.poll(visible).toBe(false)
  expect(await pending.evaluate(s => s.warnings)).toBe(0)
  await app.evaluate(({ app }) => app.quit())
  await expect.poll(visible).toBe(true)
  expect(await pending.evaluate(s => s.warnings)).toBe(1)
  await hide()
  await expect.poll(visible).toBe(false)
  await pending.evaluate(s => s.save!())
  await expect.poll(() => readFile(file, 'utf8').catch(() => '')).toContain('CloudDock')
  await app.evaluate(({ app }) => app.emit('activate'))
})

test('桌面 · 保存连接、重启后修改内容类型、自定义域名与浏览器访问限制', async ({ desktop }) => {
  test.skip(!hasMinio)
  test.setTimeout(120000)
  const fixture = await minio()
  const { config } = fixture
  const direct = new S3Store(config)
  const bucket = 'desktop-test'
  const { root } = desktop
  try {
    await direct.createBucket(bucket)
    const { page: p } = await desktop.launch()
    await p.getByLabel('偏好设置').click()
    await p.getByText('深色', { exact: true }).click()
    await p.getByText('完成', { exact: true }).click()
    await p.getByLabel('收藏存储桶', { exact: true }).click()
    await p.getByRole('button', { name: '新建连接' }).click()
    await p.getByRole('button', { name: 'MinIO S3' }).click()
    await p.getByPlaceholder('MinIO S3').fill('重启测试')
    await p.getByPlaceholder('http://127.0.0.1:9000').fill(config.endpoint)
    await p.getByPlaceholder('输入访问密钥 ID').fill(config.accessKey)
    await p.getByPlaceholder('输入访问密钥', { exact: true }).fill(config.secretKey)
    await p.getByPlaceholder('留空列出所有可访问的桶').fill(bucket)
    await p.getByLabel(/在此设备上记住密钥/).check()
    await p.getByRole('button', { name: '保存并连接' }).click()
    await expect(p.locator('.file-heading h1')).toHaveText(bucket)
    const alias = 'https://files.example.com'
    await p.getByRole('button', { name: '自定义域名' }).click()
    await p.getByLabel('自定义域名 1', { exact: true }).fill(alias)
    await p.getByRole('button', { name: '保存设置' }).click()
    await expect(p.locator('.domain-count')).toHaveText('1')
    const cipher = await readFile(join(root, 'storage/connections.json'), 'utf8')
    expect(cipher.includes(config.accessKey) || cipher.includes(config.secretKey)).toBeFalsy()
    const plain = Buffer.from(JSON.parse(cipher)[0].sealed, 'base64').toString('utf8')
    expect(plain.includes(config.secretKey) || plain.includes(alias) || cipher.includes(alias)).toBeFalsy()
    await expect.poll(() => readFile(join(root, 'storage/preferences.json'), 'utf8')).toContain(bucket)
    const { app, page: reopened } = await desktop.launch()
    await expect(reopened.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(reopened.locator('.favorites')).toContainText('design-assets')
    await expect(reopened.locator('.current-info')).toContainText('重启测试')
    await expect(reopened.locator('.file-heading h1')).toHaveText(bucket)
    await expect(reopened.locator('.file-body')).toContainText('此目录为空')
    await expect(reopened.locator('.domain-count')).toHaveText('1')
    const key = '临时 +%#.txt'
    const content = Buffer.from('test')
    await direct.put(bucket, key, Readable.from(content), { size: content.length, contentType: 'text/plain' })
    await reopened.getByLabel('刷新', { exact: true }).click()
    // Object updates use the management connection even with a custom link domain.
    await reopened.getByRole('button', { name: key + ' 更多操作', exact: true }).click()
    await reopened.getByRole('menuitem', { name: '修改内容类型' }).click()
    const newType = 'text/plain; charset=utf-8'
    await reopened.getByLabel('新内容类型').fill(newType)
    await reopened.getByRole('button', { name: '保存内容类型' }).click()
    await expect(reopened.getByRole('dialog')).toContainText('内容类型已更新为 ' + newType)
    expect((await direct.head(bucket, key)).contentType).toBe(newType)
    expect(await buffer(await direct.read(bucket, key))).toEqual(content)
    await reopened.keyboard.press('Escape')
    await reopened.getByLabel('获取临时链接 ' + key).click()
    await expect(reopened.getByLabel('访问域名', { exact: true })).toHaveValue(alias)
    await reopened.getByRole('button', { name: '访问地址', exact: true }).click()
    const link = alias + '/' + encodeURIComponent(key)
    await expect(reopened.getByLabel('对象链接', { exact: true })).toHaveValue(link)
    // Intercept the OS launcher. No external browser or network is used by this test.
    await app.evaluate(({ shell }) => {
      const urls: string[] = []
      Object.assign(globalThis, { openedLinks: urls })
      const record = async (value: string) => { urls.push(value) }
      shell.openExternal = record
      if (shell.openExternal !== record) throw new Error('Unmocked external browser')
    })
    const opened = () => app.evaluate(() => (globalThis as typeof globalThis & { openedLinks: string[] }).openedLinks)
    await reopened.evaluate(() => {
      window.open('https://files.example.com/not-issued')
      window.open('file:///invalid')
    })
    await reopened.getByRole('button', { name: '打开链接' }).click()
    await expect.poll(opened).toEqual([link])
    await reopened.getByRole('button', { name: '签名地址', exact: true }).click()
    await reopened.getByRole('button', { name: '生成链接' }).click()
    const signed = await reopened.getByLabel('对象链接', { exact: true }).inputValue()
    expect(new URL(signed).searchParams.has('X-Amz-Signature')).toBeTruthy()
    await reopened.getByRole('button', { name: '打开链接' }).click()
    await expect.poll(opened).toEqual([link, signed])
  } finally {
    direct.close()
    await fixture.close()
  }
})
