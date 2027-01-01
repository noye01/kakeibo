import { chromium, expect, test, type Page } from '@playwright/test'
import { openTab, record } from './fixture'
import { homeServer } from './home'

test.describe.configure({ mode: 'serial' })
const home = homeServer()

const add = async (page: Page, amount: string, memo: string) => {
  await record(page, amount, memo)
  await expect(page.locator('.toast')).toContainText(`${memo} ¥`)
}
const openHistory = async (page: Page) => {
  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: 'すべて見る' }).click()
}
/** その記録が、名前付きの 1 行として履歴に出る */
const expectRow = (page: Page, memo: string, member: string) =>
  expect(page.locator('.history .row').filter({ hasText: memo })).toContainText(member)

test('2 台で登録し、PC の停止中の入力も再開後に同期される', async ({ browser }) => {
  const [ca, cb] = [await browser.newContext(), await browser.newContext()]
  const a = await home.openApp(ca, 'たろう')
  const b = await home.openApp(cb, 'はなこ')

  await add(a.page, '1280', 'スーパー')
  await expect.poll(() => home.store.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind = 'transactions'").get()!.n).toBe(1)
  await b.page.locator('.sync-bar').click()
  await openHistory(b.page)
  await expectRow(b.page, 'スーパー', 'たろう')

  await a.page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await home.stop()
  // iPhone では、登録後もコード付きの URL から起動する
  await a.page.goto(a.url)
  await add(a.page, '300', '外出中')
  await expect(a.page.locator('.sync-bar')).toContainText('未送信 1 件')
  await expect(a.page.locator('.pair')).toHaveCount(0)
  await add(b.page, '1280', '同じ買い物')

  await home.start()
  for (const p of [a.page, b.page, a.page]) {
    await p.locator('.sync-bar').click()
    await expect(p.locator('.sync-bar')).toHaveText(/^最終同期 [^・]*$/)
  }
  await openHistory(b.page)
  await expectRow(b.page, '外出中', 'たろう')

  await openTab(a.page, 'ホーム')
  await a.page.getByRole('button', { name: '設定', exact: true }).click()
  await expect(a.page.getByText('重複の可能性がある取引 (1 組)')).toBeVisible()
  await a.page.getByText('はなこ: 食費 同じ買い物').locator('..').getByRole('button').click()
  await expect(a.page.getByText('重複の可能性がある取引')).toHaveCount(0)
  await ca.close()
  await cb.close()
})

test('アプリを閉じていても、通知を受けたときに未送信の入力を送る', async () => {
  // 既定の chromium-headless-shell は通知に対応しない
  const browser = await chromium.launch({ channel: 'chromium' })
  const context = await browser.newContext()
  await context.grantPermissions(['notifications'], { origin: home.origin })
  const { page } = await home.openApp(context, 'たろう')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await home.stop()
  await add(page, '450', '閉じる前')

  const cdp = await context.newCDPSession(page)
  let registrationId = ''
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
    registrationId = e.registrations.find((r) => r.scopeURL === `${home.origin}/`)?.registrationId ?? registrationId
  })
  await cdp.send('ServiceWorker.enable')
  await expect.poll(() => registrationId).not.toBe('')
  await page.goto('about:blank')
  await home.start()
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: home.origin, registrationId, data: '' })
  await expect
    .poll(() => home.store.db.prepare("SELECT json FROM records WHERE kind = 'transactions'").all().map((r) => JSON.parse(r.json as string).memo))
    .toEqual(['閉じる前'])

  await page.goto(home.origin)
  await expect
    .poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.body)))
    .toEqual(['自宅の PC と同期しました'])
  await browser.close()
})

test('登録を取り消した端末は、データを残したまま再登録できる', async ({ page }) => {
  await page.goto(`${home.origin}/?pair=${home.pairing.issue('たろう')}`)
  await page.getByRole('button', { name: 'このブラウザで使う' }).click()
  await expect(page.locator('.sync-bar')).toContainText('最終同期')
  await add(page, '100', '残す')
  home.store.removeDevice(home.store.listDevices()[0]!.id)
  await page.locator('.sync-bar').click()
  await expect(page.getByRole('heading', { name: '端末の再登録' })).toBeVisible()
  await page.getByRole('textbox', { name: '登録コード' }).fill('AAAAAAAAAA')
  await page.getByRole('button', { name: '登録', exact: true }).first().click()
  await expect(page.getByRole('alert')).toContainText('無効か、期限切れ')
  await page.getByRole('textbox', { name: '登録コード' }).fill(home.pairing.issue('たろう'))
  await page.getByRole('button', { name: '登録', exact: true }).first().click()
  await expect(page.locator('.pair')).toHaveCount(0)
  await openHistory(page)
  await expect(page.locator('.history')).toContainText('残す')
})
