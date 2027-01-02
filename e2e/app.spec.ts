import { expect, test, type Page } from '@playwright/test'
import { preview } from 'vite'
import { noOverflow, openMoney, openTab, record } from './fixture'

const openSettings = async (page: Page) => {
  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: '設定', exact: true }).click()
}

const openHistory = async (page: Page) => {
  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: 'すべて見る' }).click()
}
const openReport = async (page: Page) => {
  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: /レポートを開く/ }).click()
}

test('支出と収入を記録し、履歴とレポートに反映される', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: '記録', exact: true }).click()
  for (const key of ['1', '2', '8', '0']) await page.locator('.keys').getByRole('button', { name: key, exact: true }).click()
  await page.getByRole('button', { name: '食費' }).click()
  await page.getByRole('textbox', { name: 'メモ' }).fill('スーパー')
  await page.getByRole('button', { name: '記録する' }).click()
  await expect(page.locator('.toast')).toContainText('スーパー ¥1,280 を記録しました')

  await page.getByRole('button', { name: '記録', exact: true }).click()
  await page.getByRole('button', { name: '収入' }).click()
  await page.keyboard.type('300000')
  await page.getByRole('button', { name: '記録する' }).click()

  await openHistory(page)
  await expect(page.locator('.history')).toContainText('スーパー')
  await expect(page.locator('.history')).toContainText('¥1,280')
  await expect(page.locator('.history')).toContainText('+¥300,000')

  await openReport(page)
  await expect(page.locator('.summary')).toContainText('¥300,000')
  await expect(page.locator('.summary')).toContainText('+¥298,720')
  await expect(page.locator('.cat-bars')).toContainText('食費')
})

test('記録の修正、削除、取り消し', async ({ page }) => {
  await page.goto('./')
  await record(page, 500)
  await openHistory(page)
  await page.locator('.history .row').click()
  await page.getByRole('textbox', { name: '金額 (円)' }).fill('700')
  await page.getByRole('button', { name: '保存する' }).click()
  await expect(page.locator('.history .row')).toContainText('¥700')
  await page.locator('.history .row').click()
  await page.getByRole('button', { name: 'この記録を消す' }).click()
  await expect(page.getByText('記録はありません')).toBeVisible()
  await page.getByRole('button', { name: '取り消す' }).click()
  await expect(page.locator('.history .row')).toContainText('¥700')
})

// Playwright の WebKit は setOffline 中の再読み込みで内部エラーになるため、配信サーバーを実際に止めて検証する
test('Service Worker 登録後はサーバーに接続できなくても起動・記録できる', async ({ page }, testInfo) => {
  const port = 4200 + testInfo.workerIndex
  const server = await preview({ preview: { port, strictPort: true }, logLevel: 'silent' })
  const url = `http://localhost:${port}${process.env.BASE_PATH ?? '/'}`
  try {
    await page.goto(url)
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    await page.reload()
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  } finally {
    await server.close()
  }
  await expect(fetch(url)).rejects.toThrow()

  await page.reload()
  await record(page, 100)
  await expect(page.locator('.toast')).toContainText('¥100 を記録しました')
})

test('JSON 書き出し → 取り込みで重複しない', async ({ page }) => {
  await page.goto('./')
  await record(page, 999)
  await openSettings(page)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'JSON 書き出し' }).click()])
  const path = await download.path()
  await page.locator('input[type=file]').setInputFiles(path)
  await expect(page.locator('.card').first()).toContainText('取引 0 件')
})

test('外部ホストへの通信が発生しない', async ({ page }) => {
  const external: string[] = []
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4173')) external.push(r.url()) })
  await page.goto('./')
  await record(page, 100)
  await openHistory(page)
  await openReport(page)
  for (const tab of ['資産', 'カード', '目標', '返済'] as const) await openMoney(page, tab)
  await openSettings(page)
  expect(external).toEqual([])
})

test('Android 版: 決済通知を自動で登録し、カテゴリの修正を次回から適用する', async ({ page }) => {
  await page.addInitScript(() => {
    const notice = (id: string, amount: number) => ({
      id, packageName: 'jp.ne.paypay.android.app', title: '取引が完了しました',
      text: `金額:${amount}円\n店舗名:架空の長い名前の専門店 渋谷スクエア東口店\n取引番号:${id}`, postedAt: Date.now(),
    })
    let pending = [notice('T1', 1200)]
    Object.assign(window, {
      pushNotice: (id: string, amount: number) => { pending.push(notice(id, amount)); window.dispatchEvent(new Event('kakeibo:notice')) },
      KakeiboNative: {
        pendingNotices: () => JSON.stringify(pending),
        ackNotices: (ids: string) => { Object.assign(window, { acked: ids }); pending = pending.filter((n) => !(JSON.parse(ids) as string[]).includes(n.id)) },
        hasNoticeAccess: () => true,
      },
    })
  })
  await page.goto('./')
  // 初回起動でも、取り込んだ通知を処理済みにする
  await expect.poll(() => page.evaluate(() => (window as unknown as { acked?: string }).acked)).toBe('["T1"]')
  await page.getByRole('button', { name: '確認待ち 1 件を確認する' }).click()
  const panel = page.locator('.inbox')
  await expect(panel).toContainText('架空の長い名前の専門店 渋谷スクエア東口店')
  await expect(panel).toContainText('¥1,200')
  // 長い店名でも画面の横幅からはみ出さない
  expect(await noOverflow(page)).toBe(true)
  await panel.getByRole('combobox', { name: 'カテゴリ' }).selectOption({ label: '娯楽' })
  // 支払い元が書かれていない通知は、OK を押すまで確認を求める
  await panel.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(panel).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { pushNotice(id: string, a: number): void }).pushNotice('T2', 800))
  await openReport(page)
  await expect(page.locator('.cat-bars')).toContainText('娯楽')
  await expect(page.locator('.summary')).toContainText('¥2,000')
})
