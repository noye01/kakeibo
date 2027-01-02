import { defineConfig } from 'vite'

// 家計簿サーバーを、依存パッケージ込みの 1 ファイルにまとめる
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: { ssr: 'server/main.ts', outDir: 'dist-server', target: 'node22', rollupOptions: { output: { entryFileNames: 'server.mjs' } } },
})
