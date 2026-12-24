import { join, resolve } from 'node:path'
import * as sea from 'node:sea'
import acme from 'acme-client'
import { restoreBackup } from './backup'
import { logToFile } from './log'
import { Runtime } from './runtime'
import { loadAssets, loadEmbeddedAssets } from './static'
import { install, installInteractively, uninstall, windowsDataDir } from './windows'

const env = process.env
const packaged = sea.isSea()
const windowsPackage = packaged && process.platform === 'win32'
const dataDir = resolve(env.KAKEIBO_DATA_DIR ?? (windowsPackage ? windowsDataDir() : 'data'))
const port = Number(env.KAKEIBO_PORT ?? 8443)
const adminPort = Number(env.KAKEIBO_ADMIN_PORT ?? 8788)

const run = async () => {
  if (windowsPackage) logToFile(dataDir)
  const runtime = new Runtime({
    dataDir,
    assets: packaged ? loadEmbeddedAssets(sea) : loadAssets(resolve(env.KAKEIBO_ASSETS_DIR ?? 'dist-home')),
    port,
    adminPort,
    acmeDirectoryUrl: env.KAKEIBO_ACME_URL ?? acme.directory.letsencrypt.production,
  })
  await runtime.start()
  console.log(`管理画面: http://127.0.0.1:${adminPort}/`)
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void runtime.stop().then(() => process.exit(0)))
}

const restore = (source: string | undefined) => {
  if (!source) throw new Error('使い方: restore <バックアップファイル> (家計簿サーバーを止めてから実行)')
  restoreBackup(resolve(source), join(dataDir, 'kakeibo.sqlite'))
  console.log('復元しました。家計簿サーバーを起動すると、スマホの内容も自動で統合されます。')
}

// 単一実行ファイルでも、process.argv[1] は実行ファイルのパスになる
const [command = windowsPackage ? 'setup' : 'run', argument] = process.argv.slice(2)
try {
  if (command === 'run') await run()
  else if (command === 'restore') restore(argument)
  else if (windowsPackage && command === 'setup') installInteractively(adminPort)
  else if (windowsPackage && command === 'install') install(port, adminPort)
  else if (windowsPackage && command === 'uninstall') uninstall()
  else throw new Error(`不明なコマンドです: ${command}`)
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}
