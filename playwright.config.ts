import { defineConfig, devices } from '@playwright/test'

// 配信時と同じサブパスで検証できるよう、vite.config.ts と同じ BASE_PATH を使う
const base = process.env.BASE_PATH ?? '/'

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: `http://localhost:4173${base}`, locale: 'ja-JP' },
  webServer: { command: 'npm run build && npm run build:home && npm run preview -- --port 4173 --strictPort', port: 4173, reuseExistingServer: true },
  projects: [
    { name: 'iphone', use: { ...devices['iPhone 15'], browserName: process.env.E2E_WEBKIT ? 'webkit' : 'chromium' } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    // 使い方のテストは件数が多いため、実際に使うスマホの 2 種類だけで実行する
    { name: 'desktop', testIgnore: 'usage.spec.ts', use: { ...devices['Desktop Chrome'] } },
  ],
})
