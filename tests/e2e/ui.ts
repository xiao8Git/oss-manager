import { test as base, expect, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { listen } from '../../server/http'

export const test = base.extend<{ ui: Page }>({
  ui: async ({ page }, use) => {
    const root = await mkdtemp(join(tmpdir(), 'clouddock-ui-'))
    const server = await listen({ root, samples: resolve('assets/samples'), ui: resolve('dist/ui'), port: 0 })
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', msg => { if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(msg.text()) })
    try {
      await page.goto(server.url)
      await expect(page.locator('.file-row')).toHaveCount(9)
      await use(page)
      expect(errors).toEqual([])
    } finally {
      server.close()
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }
})
export const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).first()
export const item = (p: Page, key: string) => p.locator('.file-link').filter({ hasText: key })
export const menu = (p: Page, key: string) => p.getByRole('menuitem', { name: key, exact: true })
export const dialog = (p: Page) => p.getByRole('dialog').last()
