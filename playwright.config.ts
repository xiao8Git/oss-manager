import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const chrome = (process.platform === 'win32' && existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')) ||
  (process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'))
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45000,
  expect: { timeout: 7000 },
  workers: 2,
  reporter: 'list',
  outputDir: '.test-results',
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || (chrome ? 'chrome' : undefined),
    locale: 'zh-CN',
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    actionTimeout: 7000
  }
})
