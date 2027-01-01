import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { ocrFiles } from './scripts/ocr-models.mjs'

// 配信先のサブパス (例: GitHub Pages の /kakeibo/) は BASE_PATH で指定する
// 自宅サーバーと APK では、常にオリジン直下に置く
const baseOf = (mode: string) => (mode in OUT_DIR ? '/' : (process.env.BASE_PATH ?? '/'))

/** home: 家計簿サーバーが配信する共有版 / android: APK に同梱する画面 (android/app/build.gradle.kts が参照する) */
const OUT_DIR: Record<string, string> = { home: 'dist-home', android: 'dist-android' }

/**
 * 給与明細の写真を端末の中で読むためのモデルを、画面と一緒に配る。共有版と APK だけに入れ、Pages 版には入れない。
 * 名前に内容のハッシュを入れて /assets/ に置くので、2 回目からは端末のキャッシュを使う (server/static.ts)
 */
const ocrAssets = (enabled: boolean): Plugin => ({
  name: 'kakeibo-ocr',
  config: async (_, { command }) => {
    if (!enabled || command !== 'build') return { resolve: { alias: [{ find: /^.*\/ocr\/client$/, replacement: fileURLToPath(new URL('src/ocr/none.ts', import.meta.url)) }] } }
    files = await ocrFiles()
    return {
      // 読み取りのライブラリにも、CPU だけで動く小さい版を使わせる
      resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' }] },
      define: { __OCR_FILES__: JSON.stringify(Object.fromEntries([...files].map(([name, body]) => [name, `/${ocrPath(name, body)}`]))) },
    }
  },
  // 読み取りは WebAssembly で動く。JavaScript の eval は許さない
  transformIndexHtml: (html) => (enabled ? html.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'") : html),
  generateBundle() {
    if (this.environment.name !== 'client') return
    for (const [name, source] of files) this.emitFile({ type: 'asset', fileName: ocrPath(name, source), source })
  },
})
let files = new Map<string, Buffer>()
const ocrPath = (name: string, body: Buffer) => `assets/ocr-${createHash('sha256').update(body).digest('hex').slice(0, 10)}-${name}`

export default defineConfig(({ mode }) => ({
  base: baseOf(mode),
  build: { outDir: OUT_DIR[mode] ?? 'dist' },
  worker: { format: 'es' },
  plugins: [
    react(),
    ocrAssets(mode in OUT_DIR),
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
        background_color: '#0d0f0e',
        theme_color: '#0d0f0e',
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
