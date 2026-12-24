import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, sep } from 'node:path'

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

const toAsset = (url: string, body: Buffer): Asset => ({
  body,
  type: TYPES[extname(url)] ?? 'application/octet-stream',
  immutable: url.startsWith('/assets/'),
})

/** ビルド済みの PWA を URL パス → 内容として読み込む。列挙済みのファイルしか配信しない */
export const loadAssets = (dir: string): Map<string, Asset> => {
  const assets = new Map<string, Asset>()
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const path = join(dir, name)
    if (!statSync(path).isFile()) continue
    const url = `/${name.split(sep).join('/')}`
    assets.set(url, toAsset(url, readFileSync(path)))
  }
  return assets
}

/** 単一実行ファイルに同梱した PWA を読み込む。キーは URL パス */
export const loadEmbeddedAssets = (sea: Pick<typeof import('node:sea'), 'getAssetKeys' | 'getAsset'>): Map<string, Asset> =>
  new Map(sea.getAssetKeys().map((url) => [url, toAsset(url, Buffer.from(sea.getAsset(url)))]))
