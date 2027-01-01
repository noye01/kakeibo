// アプリアイコン (カエルのがま口財布) を Web 版と Android 版に書き出す。絵を変えたときだけ手で実行する: node scripts/generate-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

// 座標は Android のアダプティブアイコンに合わせた 108x108。中心から半径 33 の外は切り取られることがある
const BACKGROUND = '#FFC83D'
const GREEN = '#3FA65A'
const CLASP = '#FFDF6B'
const circle = (x, y, r) => `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`
const BODY = 'M30,50C24,57 24,65 27,71C30,78 40,80 54,80S78,78 81,71C84,65 84,57 78,50C72,42 64,40 54,40S36,42 30,50Z'

const shapes = [
  { d: BODY, fill: GREEN },
  { d: circle(39, 41, 9.5) + circle(69, 41, 9.5), fill: GREEN },
  { d: circle(39, 41, 6.5) + circle(69, 41, 6.5), fill: '#FFFFFF' },
  { d: circle(39.8, 41.3, 3.6) + circle(68.2, 41.3, 3.6), fill: '#1F2A24' },
  { d: 'M30.5,57Q54,69 77.5,57', stroke: CLASP, width: 4.5 },
  { d: circle(50, 59.8, 4.2) + circle(58, 59.8, 4.2), fill: CLASP },
  { d: circle(36, 68, 3.3) + circle(72, 68, 3.3), fill: '#FF8F8F' },
]
// Android のテーマアイコン用。単色なので、目と口は穴で表す
const mono = [
  { d: `${BODY}M30,55Q54,67 78,55L78,59.5Q54,71.5 30,59.5Z`, fill: '#FFFFFF' },
  { d: circle(39, 40, 9.5) + circle(39, 38, 4) + circle(69, 40, 9.5) + circle(69, 38, 4), fill: '#FFFFFF' },
]

const svg = (view) => {
  const at = (108 - view) / 2
  const paths = shapes.map((s) => (s.stroke
    ? `<path d="${s.d}" fill="none" stroke="${s.stroke}" stroke-width="${s.width}" stroke-linecap="round"/>`
    : `<path d="${s.d}" fill="${s.fill}"/>`))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${at} ${at} ${view} ${view}" style="display:block;width:100vw;height:100vh;background:${BACKGROUND}">${paths.join('')}</svg>`
}

const vector = (list) => `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
${list.map((s) => `    <path
        android:pathData="${s.d}"
${s.stroke
    ? `        android:strokeColor="${s.stroke}"\n        android:strokeWidth="${s.width}"\n        android:strokeLineCap="round" />`
    : `        android:fillType="evenOdd"\n        android:fillColor="${s.fill}" />`}`).join('\n')}
</vector>
`

const res = 'android/app/src/main/res'
mkdirSync(`${res}/drawable`, { recursive: true })
writeFileSync(`${res}/drawable/ic_launcher_foreground.xml`, vector(shapes))
writeFileSync(`${res}/drawable/ic_launcher_monochrome.xml`, vector(mono))

const browser = await chromium.launch()
for (const [path, size, view] of [
  ['public/pwa-192.png', 192, 72],
  ['public/pwa-512.png', 512, 72],
  ['public/apple-touch-icon.png', 180, 72],
  ['public/pwa-maskable-512.png', 512, 82],
  [`${res}/mipmap-xxxhdpi/ic_launcher.png`, 192, 72],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<body style="margin:0">${svg(view)}`)
  await page.screenshot({ path })
  await page.close()
}
await browser.close()
