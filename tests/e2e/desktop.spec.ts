import { test, expect } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { hasMinio, minio } from '../minio'
import { S3Store } from '../../server/providers/s3'

test('桌面 · Windows 系统加密、恢复偏好和域名、下载、重启登录与浏览器访问限制', async () => {
  test.skip(process.platform !== 'win32' || !hasMinio)
  test.setTimeout(120000)
  const root = await mkdtemp(join(tmpdir(), 'clouddock-desktop-'))
  const fixture = await minio()
  const { config } = fixture
  const direct = new S3Store(config)
  const bucket = 'desktop-test'
  let app: ElectronApplication | undefined
  async function launch() {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) if (value && key !== 'ELECTRON_RUN_AS_NODE') env[key] = value
    const packaged = !!process.env.CLOUDDOCK_PACKAGED
    app = await electron.launch({
      executablePath: packaged ? resolve('release/win-unpacked/CloudDock.exe') : require('electron') as string,
      args: packaged ? ['--user-data-dir=' + root] : [resolve('.')],
      env: { ...env, CLOUDDOCK_DESKTOP_DATA: root, CLOUDDOCK_HEADLESS: '1' }, timeout: 22000
    })
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(packaged)
    expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(root)
    const page = await app.firstWindow()
    page.on('pageerror', err => console.error(err.message))
    await expect(page.locator('.topbar')).toBeVisible()
    return page
  }
  try {
    await direct.createBucket(bucket)
    const p = await launch()
    const savedPath = join(root, 'sample.md')
    await app!.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, savedPath)
    await p.getByRole('button', { name: '下载 README.md', exact: true }).click()
    await expect.poll(() => readFile(savedPath, 'utf8').catch(() => '')).toContain('CloudDock')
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
    // A different local client must not be able to use the desktop process' API.
    expect((await fetch(p.url())).status).toBe(403)
    await app!.close()
    app = undefined
    const reopened = await launch()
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
    await reopened.getByLabel('获取临时链接 ' + key).click()
    await expect(reopened.getByLabel('访问域名', { exact: true })).toHaveValue(alias)
    await reopened.getByRole('button', { name: '访问地址', exact: true }).click()
    const link = alias + '/' + encodeURIComponent(key)
    await expect(reopened.getByLabel('对象链接', { exact: true })).toHaveValue(link)
    // Intercept the OS launcher. No external browser or network is used by this test.
    await app!.evaluate(({ shell }) => {
      const urls: string[] = []
      Object.assign(globalThis, { openedLinks: urls })
      const record = async (value: string) => { urls.push(value) }
      shell.openExternal = record
      if (shell.openExternal !== record) throw new Error('Unmocked external browser')
    })
    const opened = () => app!.evaluate(() => (globalThis as typeof globalThis & { openedLinks: string[] }).openedLinks)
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
    await app?.close()
    direct.close()
    await fixture.close()
    await rm(root, { recursive: true, force: true, maxRetries: 6 })
  }
})
