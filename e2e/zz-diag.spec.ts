import { test } from '@playwright/test'
import { seed } from './fixture'

test('切り分け', async ({ page }, info) => {
  await seed(page)
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.locator('.car .face').first().click()
  await page.getByRole('button', { name: '券面を選ぶ' }).click()
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 404, height: 640 })
    const x = c.getContext('2d')!
    x.fillStyle = '#f00'; x.fillRect(0, 0, 404, 320)
    x.fillStyle = '#00f'; x.fillRect(0, 320, 404, 320)
    return c.toDataURL('image/png').split(',')[1]!
  })
  await page.getByLabel('券面の画像').setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  const crop = page.locator('.face-view canvas')
  await crop.waitFor()
  await page.getByRole('button', { name: '回す' }).click()
  await page.getByRole('button', { name: '回す' }).click()
  await page.getByRole('button', { name: '番号を隠す' }).click()
  await crop.evaluate((c) => {
    const log: string[] = []
    Object.assign(window, { log })
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'])
      c.addEventListener(t, (e) => { const p = e as PointerEvent; const b = c.getBoundingClientRect(); log.push(`${t}@${Math.round(p.clientX)},${Math.round(p.clientY)} top=${Math.round(b.top)}`) })
  })
  const box = (await crop.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(600)
  const after = (await crop.boundingBox())!
  const row = await crop.evaluate((c: HTMLCanvasElement) => [100, 130, 200, 300, 319, 320, 321, 340, 440, 510, 540].map((x) => `${x}:${[...c.getContext('2d')!.getImageData(x, 200, 1, 1).data.slice(0, 3)].join('/')}`).join(' '))
  const log = await page.evaluate(() => (window as unknown as { log: string[] }).log)
  const [r, , b] = row.match(/ 320:(\d+)\/(\d+)\/(\d+)/)!.slice(1).map(Number)
  const ok = r! > 40 && r! < 215 && b! > 40 && b! < 215
  console.log(`DIAG ${info.repeatEachIndex} ${ok ? 'ok' : 'NG'} box=${Math.round(box.y)}/${Math.round(after.y)} ${row}${ok && info.repeatEachIndex > 2 ? '' : ` | ${log.join(' ')}`} ${errors.join(';')}`)
})
