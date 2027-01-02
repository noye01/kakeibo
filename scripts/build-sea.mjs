// 家計簿サーバーと PWA を 1 つの実行ファイルにまとめる (Node.js 26 以降)。
// 先に npm run build:home と npm run build:server を実行しておく。出力は、実行した OS 用になる。
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

const files = readdirSync('dist-home', { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join('dist-home', f)).isFile())
const config = {
  main: 'dist-server/server.mjs',
  mainFormat: 'module',
  output: join('dist-server', process.platform === 'win32' ? 'kakeibo-server.exe' : 'kakeibo-server'),
  disableExperimentalSEAWarning: true,
  execArgv: ['--no-warnings'],
  execArgvExtension: 'none',
  assets: Object.fromEntries(files.map((f) => [`/${f.split(sep).join('/')}`, join('dist-home', f)])),
}
writeFileSync('dist-server/sea-config.json', JSON.stringify(config))
execFileSync(process.execPath, ['--build-sea', 'dist-server/sea-config.json'], { stdio: 'inherit' })
