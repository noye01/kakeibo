import { createServer, type Server } from 'node:http'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { createApp } from '../server/app'
import { Pairing } from '../server/pairing'
import { loadAssets } from '../server/static'
import { Store } from '../server/store'

/** 実物の家計簿サーバーを、テストごとに新しいデータで動かす */
export const homeServer = () => {
  let port = 0
  let server: Server | null = null
  const home = {
    origin: '',
    store: null as unknown as Store,
    pairing: null as unknown as Pairing,
    start: async () => {
      const app = createApp({ store: home.store, pairing: home.pairing, origin: home.origin, vapidPublicKey: 'BAAA', assets: loadAssets('dist-home') })
      server = createServer((req, res) => void app(req, res))
      await new Promise<void>((r) => server!.listen(port, r))
    },
    stop: async () => {
      const s = server
      server = null
      s?.closeAllConnections()
      if (s) await new Promise((r) => s.close(r))
    },
    /** ホーム画面に追加したアプリとして開き、QR の URL から登録する */
    openApp: async (context: BrowserContext, member: string): Promise<{ page: Page; url: string }> => {
      await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
      const page = await context.newPage()
      const url = `${home.origin}/?pair=${home.pairing.issue(member)}`
      await page.goto(url)
      await expect(page.locator('.sync-bar')).toContainText('最終同期')
      return { page, url }
    },
  }
  // 実環境は HTTPS。ここでは localhost を安全なオリジンとして扱う Chromium でだけ、HTTP のまま検証する
  test.skip(({ browserName }) => browserName !== 'chromium', 'WebKit は HTTP の localhost で Secure 属性の Cookie を保存しない')
  test.beforeEach(async () => {
    port = 4400 + test.info().workerIndex
    home.origin = `http://localhost:${port}`
    home.store = new Store(':memory:')
    home.pairing = new Pairing()
    await home.start()
  })
  test.afterEach(async () => {
    await home.stop()
    home.store.close()
  })
  return home
}
