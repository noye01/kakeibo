import { expect, test, type Page } from '@playwright/test'
import { preview } from 'vite'

const openTab = (page: Page, name: string) => page.locator('.tabbar').getByRole('button', { name }).click()
const openSettings = async (page: Page) => {
  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: '設定', exact: true }).click()
}

test('支出を登録し、履歴とレポートに反映される', async ({ page }) => {
  await page.goto('./')
  await openTab(page, '入力')
  await page.getByRole('textbox', { name: '金額' }).fill('1,280')
  await page.getByRole('button', { name: '食費' }).click()
  await page.getByRole('textbox', { name: 'メモ' }).fill('スーパー')
  await page.getByRole('button', { name: '登録' }).click()
  await expect(page.getByRole('status')).toHaveText('支出 ¥1,280 を登録しました')

  await page.getByRole('radio', { name: '収入' }).click()
  await page.getByRole('textbox', { name: '金額' }).fill('300000')
  await page.getByRole('button', { name: '登録' }).click()

  await openTab(page, '履歴')
  await expect(page.getByText('スーパー')).toBeVisible()
  await expect(page.getByText('-¥1,280')).toBeVisible()

  await openTab(page, 'レポート')
  await expect(page.locator('.summary')).toContainText('¥300,000')
  await expect(page.locator('.summary')).toContainText('+¥298,720')
  await expect(page.locator('.cat-bars')).toContainText('食費')
})

test('取引の編集と削除', async ({ page }) => {
  await page.goto('./')
  await openTab(page, '入力')
  await page.getByRole('textbox', { name: '金額' }).fill('500')
  await page.getByRole('button', { name: '登録' }).click()
  await openTab(page, '履歴')
  await page.getByText('-¥500').click()
  await page.getByRole('textbox', { name: '金額' }).fill('700')
  await page.getByRole('button', { name: '更新' }).click()
  await expect(page.getByText('-¥700')).toBeVisible()
  await page.getByText('-¥700').click()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: '削除' }).click()
  await expect(page.getByText('取引はありません')).toBeVisible()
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
  await openTab(page, '入力')
  await page.getByRole('textbox', { name: '金額' }).fill('100')
  await page.getByRole('button', { name: '登録' }).click()
  await expect(page.getByRole('status')).toHaveText('支出 ¥100 を登録しました')
})

test('JSON 書き出し → 取り込みで重複しない', async ({ page }) => {
  await page.goto('./')
  await openTab(page, '入力')
  await page.getByRole('textbox', { name: '金額' }).fill('999')
  await page.getByRole('button', { name: '登録' }).click()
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
  await openTab(page, '入力')
  await page.getByRole('textbox', { name: '金額' }).fill('100')
  await page.getByRole('button', { name: '登録' }).click()
  for (const tab of ['履歴', 'レポート', '口座']) await openTab(page, tab)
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
        ackNotices: (ids: string) => { pending = pending.filter((n) => !(JSON.parse(ids) as string[]).includes(n.id)) },
        hasNoticeAccess: () => true,
      },
    })
  })
  await page.goto('./')
  await page.getByRole('button', { name: '確認待ち 1 件を確認する' }).click()
  const panel = page.locator('.inbox')
  await expect(panel).toContainText('架空の長い名前の専門店 渋谷スクエア東口店')
  await expect(panel).toContainText('¥1,200')
  // 長い店名でも画面の横幅からはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await panel.getByRole('combobox', { name: 'カテゴリ' }).selectOption({ label: '娯楽' })
  await expect(panel).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { pushNotice(id: string, a: number): void }).pushNotice('T2', 800))
  await openTab(page, 'レポート')
  await expect(page.locator('.cat-bars')).toContainText('娯楽')
  await expect(page.locator('.summary')).toContainText('¥2,000')
})
