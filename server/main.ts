import { join, resolve } from 'node:path'
import acme from 'acme-client'
import { restoreBackup } from './backup'
import { Runtime } from './runtime'
import { loadAssets } from './static'

const env = process.env
const dataDir = resolve(env.KAKEIBO_DATA_DIR ?? 'data')

if (process.argv[2] === 'restore') {
  const source = process.argv[3]
  if (!source) {
    console.error('使い方: restore <バックアップファイル> (家計簿サーバーを止めてから実行)')
    process.exit(1)
  }
  restoreBackup(resolve(source), join(dataDir, 'kakeibo.sqlite'))
  console.log('復元しました。家計簿サーバーを起動すると、スマホの内容も自動で統合されます。')
} else {
  const adminPort = Number(env.KAKEIBO_ADMIN_PORT ?? 8788)
  const runtime = new Runtime({
    dataDir,
    assets: loadAssets(resolve(env.KAKEIBO_ASSETS_DIR ?? 'dist')),
    port: Number(env.KAKEIBO_PORT ?? 8443),
    adminPort,
    acmeDirectoryUrl: env.KAKEIBO_ACME_URL ?? acme.directory.letsencrypt.production,
  })
  await runtime.start()
  console.log(`管理画面: http://127.0.0.1:${adminPort}/`)
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void runtime.stop().then(() => process.exit(0)))
}
