import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
}

export interface Asset {
  body: Buffer
  type: string
  /** ファイル名に内容のハッシュを含み、変化しないもの */
  immutable: boolean
}

/** ビルド済みの PWA を URL パス → 内容として読み込む。列挙済みのファイルしか配信しない */
export const loadAssets = (dir: string): Map<string, Asset> => {
  const assets = new Map<string, Asset>()
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const path = join(dir, name)
    if (!statSync(path).isFile()) continue
    const url = `/${relative(dir, path).split(sep).join('/')}`
    assets.set(url, {
      body: readFileSync(path),
      type: TYPES[extname(path)] ?? 'application/octet-stream',
      immutable: url.startsWith('/assets/'),
    })
  }
  return assets
}
