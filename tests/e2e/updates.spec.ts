import { expect, type Page } from '@playwright/test'
import type { UpdateAction, UpdateState } from '../../shared/updates'
import { releasesPage } from '../../shared/updates'
import { version } from '../../package.json'
import { btn, dialog, test } from './ui'

async function mockUpdates(p: Page, platform?: 'win' | 'mac') {
  const calls: UpdateAction[] = []
  let state: UpdateState = { current: version, platform, phase: 'idle' }
  const available: UpdateState = { ...state, phase: 'available', version: '2.10.0', size: platform ? 115 * 1024 * 1024 : undefined,
    date: '2026-12-25', notes: '优化目录浏览速度。\n修复对象详情的显示问题。\n<img src="x" onerror="alert(1)">' }
  const control = { result: available, interrupted: false, calls }
  if (platform) {
    await p.route('**/api/init', async route => {
      const response = await route.fetch()
      const body = await response.json()
      body.result.desktop = true
      body.result.updates = { current: version, platform, phase: 'idle' }
      await route.fulfill({ response, json: body })
    })
  }
  await p.route('**/api/updates', async route => {
    const action: UpdateAction = route.request().postDataJSON()
    calls.push(action)
    if (action.action === 'check') state = control.result
    if (action.action === 'install') state = { ...available, phase: 'downloading', received: available.size! / 2 }
    if (action.action === 'cancel') state = { ...available, message: '已取消下载。' }
    if (action.action === 'status' && control.interrupted) state = { ...available, message: '更新文件的 SHA-256 校验失败，已停止安装。' }
    await route.fulfill({ json: { result: state } })
  })
  await p.reload()
  await expect(p.locator('.file-row')).toHaveCount(9)
  return control
}

test('更新提醒 · 自动检查不打断其他对话框，稍后提醒、进度、取消与校验失败', async ({ ui: p }) => {
  await p.clock.install()
  const control = await mockUpdates(p, 'win')
  await btn(p, '偏好设置').click()
  await expect(p.getByLabel('自动检查 GitHub 正式版更新')).toBeChecked()
  await p.clock.fastForward(6000)
  await expect.poll(() => control.calls.length).toBe(1)
  await expect(dialog(p)).toContainText('偏好设置')
  await btn(p, '完成').click()
  await p.clock.fastForward(1300)
  await expect(dialog(p)).toContainText('发现新版本')
  await expect(dialog(p)).toContainText('当前 v' + version)
  await expect(dialog(p)).toContainText('v2.10.0')
  await expect(dialog(p)).toContainText('Windows x64 · 115 MB')
  await expect(dialog(p).locator('.update-notes img')).toHaveCount(0)
  await expect(dialog(p)).toContainText('<img src=')
  await btn(p, '稍后提醒').click()
  await expect(dialog(p)).toHaveCount(0)
  await btn(p, '查看新版本').click()
  await p.setViewportSize({ width: 375, height: 680 })
  await expect(dialog(p)).toBeVisible()
  expect(await dialog(p).locator('.modal-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await btn(p, '一键更新').click()
  await expect(dialog(p)).toContainText('50%')
  await expect(p.getByLabel('下载更新进度')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(dialog(p)).toBeVisible()
  await btn(p, '取消下载').click()
  await expect(dialog(p)).toContainText('已取消下载')
  expect(control.calls.filter(c => c.action === 'install')).toEqual([{ action: 'install', version: '2.10.0', confirmed: true }])
  await btn(p, '一键更新').click()
  await expect(dialog(p)).toContainText('50%')
  control.interrupted = true
  await p.clock.fastForward(1000)
  await expect(dialog(p)).toContainText('校验失败')
  await expect(btn(p, '一键更新')).toBeEnabled()
})

test('更新提醒 · 跳过和关闭自动检查后仍能手动检查，支持重试', async ({ ui: p }) => {
  await p.clock.install()
  const control = await mockUpdates(p, 'mac')
  await p.clock.fastForward(6000)
  await expect(dialog(p)).toContainText('macOS Universal')
  await btn(p, '跳过此版本').click()
  await expect(btn(p, '查看新版本')).toHaveCount(0)
  await p.reload()
  await expect(p.locator('.file-row')).toHaveCount(9)
  await p.clock.fastForward(6000)
  await expect.poll(() => control.calls.length).toBe(2)
  await expect(dialog(p)).toHaveCount(0)
  await btn(p, '偏好设置').click()
  await expect(dialog(p)).toContainText('已跳过 v2.10.0')
  await p.getByLabel('自动检查 GitHub 正式版更新').uncheck()
  await btn(p, '检查更新').click()
  await expect(dialog(p)).toContainText('发现新版本')
  await btn(p, '稍后提醒').click()
  await p.reload()
  await expect(p.locator('.file-row')).toHaveCount(9)
  await p.clock.fastForward(24 * 60 * 60 * 1000 + 7000)
  expect(control.calls).toHaveLength(3)
  control.result = { current: version, platform: 'mac', phase: 'error', message: '网络不可用' }
  await btn(p, '偏好设置').click()
  await expect(p.getByLabel('自动检查 GitHub 正式版更新')).not.toBeChecked()
  await btn(p, '检查更新').click()
  await expect(dialog(p)).toContainText('网络不可用')
  control.result = { current: version, platform: 'mac', phase: 'current' }
  await btn(p, '重新检查').click()
  await expect(dialog(p)).toContainText('当前没有更新的正式版')
  await expect(btn(p, '一键更新')).toHaveCount(0)
})

test('更新提醒 · 版本变化只提示一次，保留更新偏好并清除已过期的跳过记录', async ({ ui: p }) => {
  await p.clock.install()
  await p.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('dock:settings')!)
    localStorage.setItem('dock:settings', JSON.stringify({
      ...saved, lastVersion: '1.3.0', skippedVersion: '1.4.0', autoUpdate: false, parallel: 4
    }))
  })
  const control = await mockUpdates(p, 'win')
  await expect(p.locator('.toast')).toContainText('已更新到 CloudDock v' + version)
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('dock:settings')!))
  expect(saved).toMatchObject({ lastVersion: version, autoUpdate: false, parallel: 4 })
  expect(saved).not.toHaveProperty('skippedVersion')
  await p.reload()
  await expect(p.locator('.file-row')).toHaveCount(9)
  await expect(p.locator('.toast')).toHaveCount(0)
  await p.clock.fastForward(6000)
  expect(control.calls).toEqual([])
})

test('更新提醒 · 浏览器版仅手动检查，发布页固定指向本仓库', async ({ ui: p }) => {
  const control = await mockUpdates(p)
  await btn(p, '偏好设置').click()
  await expect(dialog(p)).toContainText('CloudDock v' + version)
  await expect(p.getByLabel('自动检查 GitHub 正式版更新')).toHaveCount(0)
  await btn(p, '检查更新').click()
  await expect(dialog(p)).toContainText('浏览器版需要手动更新本机服务')
  await expect(btn(p, '一键更新')).toHaveCount(0)
  await expect(dialog(p).getByRole('link', { name: '查看发布页' })).toHaveAttribute('href', releasesPage + '/latest')
  expect(control.calls).toEqual([{ action: 'check' }])
})
