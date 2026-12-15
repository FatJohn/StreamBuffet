import { defineConfig } from '@playwright/test'
import defaults from '../playwright.config'

export default defineConfig({
  ...defaults,
  testDir: '.',
  workers: 1,
  projects: [
    { name: 'Chrome', use: { channel: 'chrome' } },
    { name: 'Edge', use: { channel: 'msedge' } },
    { name: 'Firefox', use: { browserName: 'firefox' } },
  ],
})
