import { expect, type Page } from '@playwright/test'
import { oosKeys, oosServer } from '../oos-server'
import { btn, menu, test } from './ui'

async function connect(p: Page, { config }: Awaited<ReturnType<typeof oosServer>>) {
  await btn(p, '新建连接').click()
  await btn(p, '天翼云 OOS').click()
  await p.getByPlaceholder('https://oos-cn.ctyunapi.cn').fill(config.endpoint)
  await p.getByPlaceholder('输入访问密钥 ID').fill(config.accessKey)
  await p.getByPlaceholder('输入访问密钥', { exact: true }).fill(config.secretKey)
  await p.getByPlaceholder('留空列出所有可访问的桶').fill(config.bucket)
  await btn(p, '高级选项').click()
  await p.getByLabel(/路径风格访问/).check()
  await expect(p.getByLabel('使用 ListObjects V1')).toBeChecked()
  await p.getByLabel(/只读模式/).check()
  await btn(p, '保存并连接').click()
  await expect(p.locator('.file-heading h1')).toHaveText(config.bucket)
}

test('天翼云 · 1000 条分页、末页、返回、搜索与切换页大小', async ({ ui: p }) => {
  test.setTimeout(75000)
  const keys = oosKeys(2005)
  const api = await oosServer(keys, { mode: 'false-end' })
  try {
    await connect(p, api)
    const pageSize = p.getByLabel('每页显示数量')
    const next = p.locator('.pagination').getByRole('button', { name: '下一页' })
    const previous = p.locator('.pagination').getByRole('button', { name: '上一页' })
    const rows = p.locator('.file-row')
    const current = async (number: number, expected: string[]) => {
      await expect(p.locator('.pagination [aria-current=page]')).toHaveText(String(number))
      await expect(rows).toHaveCount(expected.length, { timeout: 15000 })
      await expect(rows.first()).toHaveAttribute('data-object', expected[0], { timeout: 10000 })
      expect(await rows.evaluateAll(list => list.map(el => el.getAttribute('data-object')))).toEqual(expected)
    }
    await pageSize.selectOption('1000')
    await current(1, keys.slice(0, 1000))
    await expect(previous).toBeDisabled()
    await next.click()
    await current(2, keys.slice(1000, 2000))
    await next.click()
    await current(3, keys.slice(2000))
    await expect(next).toBeDisabled()
    await previous.click()
    await current(2, keys.slice(1000, 2000))
    await pageSize.selectOption('200')
    await current(1, keys.slice(0, 200))
    await next.click()
    await current(2, keys.slice(200, 400))
    await p.getByLabel('按前缀搜索文件').fill('020')
    await current(1, keys.slice(2000))
    await expect(next).toBeDisabled()
    await expect(previous).toBeDisabled()
    expect(api.requests.every(r => r.method === 'GET' && r.limit <= 500 && !r.v2)).toBeTruthy()
  } finally { api.close() }
})

test('天翼云 · 目录树能继续到后面的文件夹，递归搜索可跨整页查找子目录中的文件', async ({ ui: p }) => {
  test.setTimeout(75000)
  const nested = 'zDir/部门/项目/报表+%2F.xlsx'
  const keys = [...Array.from({ length: 30 }, (_, i) => 'dir-' + i + '/报表.txt'),
    ...oosKeys(1030, 'm-'), ...oosKeys(1201, 'zDir/'), nested, 'zDir/部门/项目/其他.txt']
  const api = await oosServer(keys, { mode: 'no-marker' })
  try {
    await p.getByLabel('每页显示数量').selectOption('1000')
    await connect(p, api)
    const rootTree = p.locator('.tree-nodes').first()
    await expect(rootTree.locator('button.tree-row')).toHaveCount(30)
    await rootTree.getByRole('button', { name: '加载更多文件夹' }).click()
    await rootTree.locator('[title="zDir/"]').click()
    await expect(p.locator('.tree-row[title="zDir/部门/"]')).toBeVisible()
    await btn(p, '搜索范围').click()
    await menu(p, '递归列出子目录').click()
    const input = p.getByLabel('按前缀搜索文件')
    await input.fill('报表')
    const rows = p.locator('.file-row')
    await expect(rows).toHaveCount(1, { timeout: 15000 })
    await expect(rows.first()).toHaveAttribute('data-object', nested)
    expect(api.requests.some(r => r.prefix === 'zDir/' && !r.delimiter && !!r.marker)).toBeTruthy()
    await input.fill('部门/项目/')
    await expect(rows).toHaveCount(2)
    expect(api.requests.some(r => r.prefix === 'zDir/部门/项目/' && !r.delimiter)).toBeTruthy()
    expect(api.requests.every(r => r.method === 'GET')).toBeTruthy()
  } finally { api.close() }
})
