import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// 配信先のサブパス (例: GitHub Pages の /kakeibo/) は BASE_PATH で指定する
// 自宅サーバーと APK では、常にオリジン直下に置く
const baseOf = (mode: string) => (mode in OUT_DIR ? '/' : (process.env.BASE_PATH ?? '/'))

/** home: 家計簿サーバーが配信する共有版 / android: APK に同梱する画面 (android/app/build.gradle.kts が参照する) */
const OUT_DIR: Record<string, string> = { home: 'dist-home', android: 'dist-android' }

export default defineConfig(({ mode }) => ({
  base: baseOf(mode),
  build: { outDir: OUT_DIR[mode] ?? 'dist' },
  plugins: [
    react(),
    VitePWA({
      disable: mode === 'android',
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: '家計簿',
        short_name: '家計簿',
        description: mode === 'home' ? '自宅の PC で共有する家計簿' : '端末内にのみ保存する家計簿',
        lang: 'ja',
        start_url: baseOf(mode),
        scope: baseOf(mode),
        display: 'standalone',
        background_color: '#f6f7f9',
        theme_color: '#2f6fed',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: { globPatterns: ['**/*.{js,css,html,png}'] },
    }),
  ],
}))
