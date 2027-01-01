import { createServer, type Server } from 'node:http'
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { createApp } from '../server/app'
import { Pairing } from '../server/pairing'
import { loadAssets } from '../server/static'
import { Store } from '../server/store'

// 実環境は HTTPS。ここでは localhost を安全なオリジンとして扱う Chromium でだけ、HTTP のまま検証する
test.skip(({ browserName }) => browserName !== 'chromium', 'WebKit は HTTP の localhost で Secure 属性の Cookie を保存しない')
test.describe.configure({ mode: 'serial' })

let port: number
let origin: string
let store: Store
let pairing: Pairing
let server: Server | null = null

const start = async () => {
  const app = createApp({ store, pairing, origin, vapidPublicKey: 'BAAA', assets: loadAssets('dist-home') })
  server = createServer((req, res) => void app(req, res))
  await new Promise<void>((r) => server!.listen(port, r))
}
const stop = async () => {
  const s = server
  server = null
  s?.closeAllConnections()
  if (s) await new Promise((r) => s.close(r))
}

test.beforeEach(async () => {
  port = 4400 + test.info().workerIndex
  origin = `http://localhost:${port}`
  store = new Store(':memory:')
  pairing = new Pairing()
  await start()
})
test.afterEach(async () => {
  await stop()
  store.close()
})

/** ホーム画面に追加したアプリとして開き、QR の URL から登録する */
const openApp = async (context: BrowserContext, member: string): Promise<{ page: Page; url: string }> => {
  await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  const page = await context.newPage()
  const url = `${origin}/?pair=${pairing.issue(member)}`
  await page.goto(url)
  await expect(page.locator('.sync-bar')).toContainText('最終同期')
  return { page, url }
}

const add = async (page: Page, amount: string, memo: string) => {
  await page.getByRole('button', { name: '入力' }).click()
  await page.getByRole('textbox', { name: '金額' }).fill(amount)
  await page.getByRole('textbox', { name: 'メモ' }).fill(memo)
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await expect(page.getByText('を登録しました')).toBeVisible()
}

test('2 台で登録し、PC の停止中の入力も再開後に同期される', async ({ browser }) => {
  const [ca, cb] = [await browser.newContext(), await browser.newContext()]
  const a = await openApp(ca, 'たろう')
  const b = await openApp(cb, 'はなこ')

  await add(a.page, '1280', 'スーパー')
  await expect.poll(() => store.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind = 'transactions'").get()!.n).toBe(1)
  await b.page.locator('.sync-bar').click()
  await b.page.locator('.tabbar').getByRole('button', { name: '履歴' }).click()
  await expect(b.page.getByText('たろうスーパー')).toBeVisible()

  await a.page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await stop()
  // iPhone では、登録後もコード付きの URL から起動する
  await a.page.goto(a.url)
  await add(a.page, '300', '外出中')
  await expect(a.page.locator('.sync-bar')).toContainText('未送信 1 件')
  await expect(a.page.locator('.pair')).toHaveCount(0)
  await add(b.page, '1280', '同じ買い物')

  await start()
  for (const p of [a.page, b.page, a.page]) {
    await p.locator('.sync-bar').click()
    await expect(p.locator('.sync-bar')).toHaveText(/^最終同期 [^・]*$/)
  }
  await b.page.locator('.tabbar').getByRole('button', { name: '履歴' }).click()
  await expect(b.page.getByText('たろう外出中')).toBeVisible()

  await a.page.locator('.tabbar').getByRole('button', { name: 'ホーム' }).click()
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
  await context.grantPermissions(['notifications'], { origin })
  const { page } = await openApp(context, 'たろう')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await stop()
  await add(page, '450', '閉じる前')

  const cdp = await context.newCDPSession(page)
  let registrationId = ''
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
    registrationId = e.registrations.find((r) => r.scopeURL === `${origin}/`)?.registrationId ?? registrationId
  })
  await cdp.send('ServiceWorker.enable')
  await expect.poll(() => registrationId).not.toBe('')
  await page.goto('about:blank')
  await start()
  await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId, data: '' })
  await expect
    .poll(() => store.db.prepare("SELECT json FROM records WHERE kind = 'transactions'").all().map((r) => JSON.parse(r.json as string).memo))
    .toEqual(['閉じる前'])

  await page.goto(origin)
  await expect
    .poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.body)))
    .toEqual(['自宅の PC と同期しました'])
  await browser.close()
})

test('登録を取り消した端末は、データを残したまま再登録できる', async ({ page }) => {
  await page.goto(`${origin}/?pair=${pairing.issue('たろう')}`)
  await page.getByRole('button', { name: 'このブラウザで使う' }).click()
  await expect(page.locator('.sync-bar')).toContainText('最終同期')
  await add(page, '100', '残す')
  store.removeDevice(store.listDevices()[0]!.id)
  await page.locator('.sync-bar').click()
  await expect(page.getByRole('heading', { name: '端末の再登録' })).toBeVisible()
  await page.getByRole('textbox', { name: '登録コード' }).fill('AAAAAAAAAA')
  await page.getByRole('button', { name: '登録', exact: true }).first().click()
  await expect(page.getByRole('alert')).toContainText('無効か、期限切れ')
  await page.getByRole('textbox', { name: '登録コード' }).fill(pairing.issue('たろう'))
  await page.getByRole('button', { name: '登録', exact: true }).first().click()
  await expect(page.locator('.pair')).toHaveCount(0)
  await page.locator('.tabbar').getByRole('button', { name: '履歴' }).click()
  await expect(page.getByText('残す')).toBeVisible()
})
