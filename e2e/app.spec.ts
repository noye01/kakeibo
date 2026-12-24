import { expect, test } from '@playwright/test'

test('支出を登録し、履歴とレポートに反映される', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('textbox', { name: '金額' }).fill('1,280')
  await page.getByRole('button', { name: '食費' }).click()
  await page.getByRole('textbox', { name: 'メモ' }).fill('スーパー')
  await page.getByRole('button', { name: '登録' }).click()
  await expect(page.getByRole('status')).toHaveText('支出 ¥1,280 を登録しました')

  await page.getByRole('radio', { name: '収入' }).click()
  await page.getByRole('textbox', { name: '金額' }).fill('300000')
  await page.getByRole('button', { name: '登録' }).click()

  await page.getByRole('button', { name: /履歴/ }).click()
  await expect(page.getByText('スーパー')).toBeVisible()
  await expect(page.getByText('-¥1,280')).toBeVisible()

  await page.getByRole('button', { name: /レポート/ }).click()
  await expect(page.locator('.summary')).toContainText('¥300,000')
  await expect(page.locator('.summary')).toContainText('+¥298,720')
  await expect(page.locator('.cat-bars')).toContainText('食費')
})

test('取引の編集と削除', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('textbox', { name: '金額' }).fill('500')
  await page.getByRole('button', { name: '登録' }).click()
  await page.getByRole('button', { name: /履歴/ }).click()
  await page.getByText('-¥500').click()
  await page.getByRole('textbox', { name: '金額' }).fill('700')
  await page.getByRole('button', { name: '更新' }).click()
  await expect(page.getByText('-¥700')).toBeVisible()
  await page.getByText('-¥700').click()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: '削除' }).click()
  await expect(page.getByText('取引はありません')).toBeVisible()
})

test('Service Worker 登録後はオフラインでも起動・記録できる', async ({ page, context }) => {
  await page.goto('./')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('textbox', { name: '金額' }).fill('100')
  await page.getByRole('button', { name: '登録' }).click()
  await expect(page.getByRole('status')).toHaveText('支出 ¥100 を登録しました')
  await context.setOffline(false)
})

test('JSON 書き出し → 取り込みで重複しない', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('textbox', { name: '金額' }).fill('999')
  await page.getByRole('button', { name: '登録' }).click()
  await page.getByRole('button', { name: /設定/ }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'JSON 書き出し' }).click()])
  const path = await download.path()
  await page.locator('input[type=file]').setInputFiles(path)
  await expect(page.locator('.card').first()).toContainText('取引 0 件')
})

test('外部ホストへの通信が発生しない', async ({ page }) => {
  const external: string[] = []
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4173')) external.push(r.url()) })
  await page.goto('./')
  await page.getByRole('textbox', { name: '金額' }).fill('100')
  await page.getByRole('button', { name: '登録' }).click()
  for (const tab of [/履歴/, /レポート/, /設定/]) await page.getByRole('button', { name: tab }).click()
  expect(external).toEqual([])
})
