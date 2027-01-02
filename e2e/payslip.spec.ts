import { expect, test, type Page } from '@playwright/test'
import { household, noOverflow, openMoney, problems, seed } from './fixture'
import { homeServer } from './home'

const home = homeServer()

const addItem = async (page: Page, name: string, value: string) => {
  await page.getByRole('button', { name: '項目を足す' }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: '名前' }).fill(name)
  await page.getByRole('dialog').getByRole('button', { name: '足す', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('textbox', { name: new RegExp(`^${name} \\(`) }).fill(value)
}
const fill = (page: Page, name: string, value: string) => page.getByRole('textbox', { name: new RegExp(`^${name} \\(`) }).fill(value)
const save = (page: Page) => page.getByRole('button', { name: '保存する', exact: true })
const sync = async (page: Page) => {
  await page.locator('.sync-bar').click()
  await expect(page.locator('.sync-bar')).toHaveText(/^最終同期 [^・]*$/)
}

test('手入力だけで保存し、翌月は引き継いで直す。配偶者には収入だけが届く', async ({ browser }) => {
  const [ca, cb] = [await browser.newContext(), await browser.newContext()]
  const { page } = await home.openApp(ca, 'たろう')
  const wife = (await home.openApp(cb, 'はなこ')).page
  const seen: string[] = []
  wife.on('response', async (r) => { if (r.url().endsWith('/api/sync')) seen.push(await r.text()) })
  const outside: string[] = []
  page.on('request', (r) => { if (!r.url().startsWith(home.origin) && !/^(blob|data):/.test(r.url())) outside.push(r.url()) })

  await openMoney(page, '資産')
  await page.getByRole('button', { name: /給与明細/ }).click()
  await page.getByRole('button', { name: '明細を入れる' }).click()
  await page.getByLabel('支給日').fill('2026-11-25')
  for (const [n, v] of [['基本給', '250000'], ['架空手当', '30000'], ['健康保険料', '12000'], ['所得税', '6000'], ['持株会', '7000'], ['残業時間', '12:30']]) await addItem(page, n, v)
  await expect(page.getByText('総支給額を入れてください。')).toBeVisible()
  await fill(page, '総支給額', '281000')
  await fill(page, '控除合計', '25000')
  await fill(page, '差引支給額', '255000')
  await expect(page.getByText(/総支給額が ¥1,000 合いません/)).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await fill(page, '総支給額', '280000')
  await expect(page.getByText('内訳と合計が一致しています')).toBeVisible()
  await save(page).click()
  await expect(page.locator('.huge:visible')).toHaveText('¥255,000')

  await page.getByRole('button', { name: '次の明細を入れる' }).click()
  await expect(page.getByLabel('支給日')).toHaveValue('2026-12-25')
  await expect(page.getByRole('textbox', { name: /^基本給/ })).toHaveValue('250,000')
  await expect(page.getByRole('textbox', { name: /^残業時間/ })).toHaveValue('')
  await fill(page, '総支給額', '285000')
  await fill(page, '控除合計', '25000')
  await fill(page, '差引支給額', '260000')
  await expect(page.getByText(/総支給額が ¥5,000 合いません/)).toBeVisible()
  // 途中で離れても、続きから入れられる
  await page.getByRole('button', { name: '戻る' }).click()
  await page.getByRole('button', { name: '次の明細を入れる' }).click()
  await expect(page.getByText('前に入れた途中の内容です。')).toBeVisible()
  await fill(page, '架空手当', '35000')
  await fill(page, '残業時間', '15')
  await save(page).click()
  await expect(page.getByText('前回より +¥5,000')).toHaveCount(2)
  await expect(page.getByText('前回より +2:30')).toBeVisible()
  await expect(page.getByText('給与の推移')).toBeVisible()
  await expect(page.getByText('2026年の合計')).toBeVisible()
  expect(await noOverflow(page)).toBe(true)
  await sync(page)

  await sync(wife)
  await openMoney(wife, '資産')
  await expect(wife.getByRole('button', { name: /給与明細/ })).toContainText('内訳と残業時間を残す')
  const stored = await wife.evaluate(() => new Promise<string>((resolve) => {
    const open = indexedDB.open('kakeibo')
    open.onsuccess = () => {
      const names = [...open.result.objectStoreNames]
      const t = open.result.transaction(names)
      const reqs = names.map((n) => t.objectStore(n).getAll())
      t.oncomplete = () => resolve(JSON.stringify(reqs.map((r) => r.result)))
    }
  }))
  for (const text of [stored, seen.join()]) {
    expect(text).toContain('260000')
    expect(text).not.toMatch(/架空手当|持株会|残業|285000|payslips/)
  }
  expect(outside).toEqual([])
  await ca.close()
  await cb.close()
})

test('登録済みの定期取引は、選んでから手取りに直す。削除では収入を残せる', async ({ page }) => {
  const d = household()
  const at = new Date()
  const date = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await seed(page, {
    transactions: [...d.transactions, { id: 'rec-r1-x', date, type: 'income', amount: 200_000, categoryId: 'cat-salary', memo: '給料', createdAt: 1, updatedAt: 1, deletedAt: null }],
  }, home.origin)
  await page.getByRole('button', { name: '記録', exact: true }).click()
  await page.getByRole('button', { name: '収入' }).click()
  await page.getByRole('button', { name: '給与明細を入れる' }).click()
  await addItem(page, '基本給', '210000')
  await fill(page, '総支給額', '210000')
  await fill(page, '控除合計', '0')
  await fill(page, '差引支給額', '210000')
  await expect(page.getByText('収入の記録をどうするか選んでください。')).toBeVisible()
  await page.getByRole('button', { name: /給料 ¥200,000 を ¥210,000 に直す/ }).click()
  await save(page).click()
  await page.getByRole('button', { name: '削除する' }).click()
  await page.getByRole('button', { name: '明細だけを消し、収入は残す' }).click()
  await expect(page.getByText('明細はまだありません')).toBeVisible()
  await page.getByRole('button', { name: 'ホーム', exact: true }).click()
  await page.getByRole('button', { name: 'すべて見る' }).click()
  await expect(page.locator('.history .row').filter({ hasText: '給料' })).toHaveCount(1)
  await expect(page.locator('.history')).toContainText('¥210,000')
})

/** 半年分の架空の明細。最後の 1 件は賞与 */
const half = () => {
  const now = new Date()
  const slip = (ago: number, more = {}) => {
    const d = new Date(now.getFullYear(), now.getMonth() - ago, 25)
    const payDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-25`
    const ot = 600 + ago * 95
    const items = [
      { section: 'pay', name: '基本給', value: 250_000 }, { section: 'pay', name: '時間外勤務手当 (平日および深夜)', value: ot * 30 }, { section: 'pay', name: '減額調整', value: -1000 },
      { section: 'tax', name: '厚生年金保険料', value: 25_000 }, { section: 'tax', name: '所得税', value: 6000 }, { section: 'saving', name: '持株会', value: 7000 },
      { section: 'work', name: '残業時間', value: ot, unit: 'time' }, { section: 'work', name: '出勤日数', value: 19.5, unit: 'day' },
    ]
    const gross = 249_000 + ot * 30
    return { id: `p${ago}`, payDate, month: payDate.slice(0, 7), kind: 'salary', items, gross, deductions: 38_000, net: gross - 38_000, transactionId: null, updatedAt: 1, deletedAt: null, ...more }
  }
  return [0, 1, 2, 3, 4, 5].map((n) => slip(n)).concat(slip(1, { id: 'b', kind: 'bonus', gross: 1_234_567, deductions: 234_567, net: 1_000_000, items: [{ section: 'pay', name: '賞与', value: 1_234_567 }, { section: 'tax', name: '所得税', value: 234_567 }] }))
}

for (const [width, height] of [[320, 568], [412, 860], [740, 360]] as const)
  test(`幅 ${width} の給与明細の画面で、はみ出しや小さすぎるボタンがない`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await seed(page, { payslips: half() }, home.origin)
    const shot = async (name: string) => {
      expect({ name, problems: await problems(page) }).toEqual({ name, problems: [] })
      if (process.env.SHOT && width === 412) await page.screenshot({ path: `${process.env.SHOT}/${name}.png`, fullPage: true })
    }
    await openMoney(page, '資産')
    await shot('asset')
    await page.getByRole('button', { name: /給与明細/ }).click()
    await shot('detail')
    await page.getByRole('button', { name: '次の明細を入れる' }).click()
    await fill(page, '総支給額', '250000')
    await fill(page, '控除合計', '38000')
    await fill(page, '差引支給額', '212000')
    await shot('form')
    await page.getByRole('button', { name: '項目を足す' }).click()
    await page.getByRole('dialog').getByRole('textbox', { name: '名前' }).fill('深夜残業時間')
    await page.waitForTimeout(500)
    await shot('item')
  })

/** 架空の明細を表示した画面を、斜めから撮ったような画像 */
const photo = async (page: Page): Promise<Buffer> => {
  const columns = [
    [['基本給', '250,000'], ['時間外手当', '31,250'], ['通勤手当', '12,480'], ['総支給額', '293,730']],
    [['健康保険', '14,810'], ['厚生年金', '25,620'], ['所得税', '6,820'], ['持株会', '10,000'], ['控除合計', '57,250']],
    [['出勤日数', '20.0'], ['残業時間', '18.50'], ['差引支給額', '236,480']],
  ]
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.setContent(`<body style="margin:0;background:#151515;font:22px sans-serif;perspective:2500px"><div style="margin:70px 90px;padding:30px;background:#fff;color:#222;transform:rotateY(9deg) rotateZ(2deg)">
    <p>社員番号　0012345　氏名　見本 太郎</p><div style="display:flex;gap:50px">${columns.map((c) => `<div style="flex:1">${c.map(([n, v]) => `<p style="display:flex;justify-content:space-between;border-bottom:1px solid #ccc;padding:8px"><span>${n}</span><span>${v}</span></p>`).join('')}</div>`).join('')}</div></div></body>`)
  return page.screenshot({ scale: 'device' })
}

test('撮った画像を端末の中だけで読み、確かめてから保存する', async ({ browser }) => {
  test.setTimeout(90_000)
  const camera = await browser.newContext({ deviceScaleFactor: 2 })
  const buffer = await photo(await camera.newPage())
  await camera.close()
  const context = await browser.newContext()
  const { page } = await home.openApp(context, 'たろう')
  const requests: Array<{ url: string; method: string }> = []
  context.on('request', (r) => requests.push({ url: r.url(), method: r.method() }))
  const blocked: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') blocked.push(m.text()) })

  await openMoney(page, '資産')
  await page.getByRole('button', { name: /給与明細/ }).click()
  await page.getByRole('button', { name: '明細を入れる' }).click()
  await page.getByLabel('画像から読む').setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer })
  await expect(page.getByRole('button', { name: /左上の角/ })).toBeVisible()
  if (process.env.SHOT) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOT}/photo.png` }))
  await page.getByRole('button', { name: 'この範囲を読む' }).click()
  await expect(page.getByText(/12 件を入れました/)).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText('内訳と合計が一致しています')).toBeVisible()
  await expect(page.getByRole('textbox', { name: /^残業時間/ })).toHaveValue('18.50')
  await expect(page.getByRole('button', { name: /^残業時間/ })).toContainText('要確認')
  await expect(page.getByRole('button', { name: /^基本給/ })).not.toContainText('要確認')
  await expect(page.locator('.payslip-form')).not.toContainText(/見本|0012345/)
  expect(home.store.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind IN ('payslips', 'transactions')").get()!.n).toBe(0)
  await save(page).click()
  await expect(page.locator('.huge:visible')).toHaveText('¥236,480')

  expect(requests.filter((r) => !r.url.startsWith(home.origin) && !/^(blob|data):/.test(r.url))).toEqual([])
  // 読み取りの間に送ったのは、同期だけ
  expect(requests.filter((r) => r.method !== 'GET' && !r.url.endsWith('/api/sync'))).toEqual([])
  expect(blocked).toEqual([])
  await context.close()
})
