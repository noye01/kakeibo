import { expect, test, type Page } from '@playwright/test'
import { household, noOverflow, openMoney, openTab, record, seed } from './fixture'

// 閉じかけのシートを取り違える不具合は動きありでしか、表示の欠けは動きなしでしか見つからないことがある
for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test.describe(reducedMotion === 'reduce' ? '動きなし' : '動きあり', () => {
    test.use({ contextOptions: { reducedMotion } })
    let errors: string[]
    test.beforeEach(async ({ page }) => {
      errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await seed(page)
    })
    test.afterEach(async ({ page }) => {
      expect(errors).toEqual([])
      expect(await page.locator('body').innerText()).not.toMatch(/NaN|Infinity|undefined|null/)
    })

    const left = (page: Page) => page.locator('.mid .figure')
    const sheet = (page: Page) => page.getByRole('dialog')
    const save = (page: Page) => sheet(page).getByRole('button', { name: '保存する' })
    const addForm = (page: Page) => sheet(page).getByRole('button', { name: '追加する' })
    const field = (page: Page, name: string) => sheet(page).getByRole('textbox', { name })
    const undo = (page: Page) => page.getByRole('button', { name: '取り消す', exact: true }).click()
    const asset = (page: Page, name: string) => page.locator('.list').getByRole('button', { name: new RegExp(`^${name}`) })
    const closed = (page: Page) => expect(sheet(page)).toHaveCount(0)

    test('昨日の支出が、昨日の棒に入る', async ({ page }) => {
      await page.getByRole('button', { name: '記録', exact: true }).click()
      await page.getByRole('button', { name: '昨日' }).click()
      await page.keyboard.type('1000')
      await page.getByRole('button', { name: '記録する' }).click()
      await expect(page.locator('.toast')).toContainText('昨日の')
      await expect(page.locator('.week button').nth(5)).toHaveAttribute('aria-label', /¥1,000/)
    })

    test('先月の日付で記録しても、今月の残りは減らない', async ({ page }) => {
      const before = await left(page).textContent()
      const last = new Date(new Date().getFullYear(), new Date().getMonth(), 0)
      await page.getByRole('button', { name: '記録', exact: true }).click()
      await page.getByRole('button', { name: 'ほか', exact: true }).click()
      await sheet(page).getByLabel('使った日').fill(`${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-15`)
      await page.getByRole('button', { name: 'この日にする' }).click()
      await closed(page)
      await page.keyboard.type('5000')
      await page.getByRole('button', { name: '記録する' }).click()
      await expect(page.locator('.toast')).toContainText('¥5,000')
      await expect(left(page)).toHaveText(before!)
    })

    test('ホームから記録を直し、消し、取り消すと、合計も合う', async ({ page }) => {
      await expect(left(page)).toHaveText('¥162,400')
      await page.locator('.row', { hasText: '架空スーパー' }).click()
      await field(page, '金額 (円)').fill('3000')
      await save(page).click()
      await expect(left(page)).toHaveText('¥162,680')
      await closed(page)
      await page.locator('.row', { hasText: '架空スーパー' }).click()
      await page.getByRole('button', { name: 'この記録を消す' }).click()
      await expect(left(page)).toHaveText('¥165,680')
      await undo(page)
      await expect(left(page)).toHaveText('¥162,680')
    })

    test('デビットで払うと口座の残高が減り、タッチ決済は元のカードに入る', async ({ page }) => {
      await page.getByRole('button', { name: '記録', exact: true }).click()
      await page.locator('.pay').getByRole('button', { name: 'デビット' }).click()
      await page.keyboard.type('7480')
      await page.getByRole('button', { name: '記録する' }).click()
      await openMoney(page, '資産')
      await expect(asset(page, 'みどり銀行')).toContainText('¥120,000')
      await page.getByRole('button', { name: '記録', exact: true }).click()
      await page.locator('.pay').getByRole('button', { name: 'タッチ' }).click()
      await page.keyboard.type('320')
      await page.getByRole('button', { name: '記録する' }).click()
      await openMoney(page, 'カード')
      await expect(page.locator('.wal .face', { hasText: '締めの利用額' }).filter({ hasText: 'カード A' })).toContainText('¥25,000')
    })

    test('口座の名前を変えると、カードの引き落とし先も変わる。外しても壊れない', async ({ page }) => {
      await openMoney(page, '資産')
      await asset(page, 'ひかり銀行').click()
      await field(page, '名前').fill('あさひ銀行')
      await save(page).click()
      await closed(page)
      await openMoney(page, 'カード')
      await expect(page.locator('.wal .face', { hasText: 'カード A' }).first()).toContainText('あさひ銀行')
      await openMoney(page, '資産')
      await asset(page, 'あさひ銀行').click()
      await page.getByRole('button', { name: '一覧から外す' }).click()
      await expect(asset(page, 'あさひ銀行')).toHaveCount(0)
      await undo(page)
      await expect(asset(page, 'あさひ銀行')).toContainText('¥240,000')
    })

    test('口座の残高が、引き落としの不足に反映される', async ({ page }) => {
      const data = household()
      const card = { closingDay: 31, paymentDay: 31, paymentMonthOffset: 1, annualFee: 0, feeMonth: 1, pointRateBp: 0, target: null, noticeSource: null }
      data.accounts = data.accounts.map((a) => (a.id === 'm1' ? { ...a, card } : a))
      data.transactions = [{ ...data.transactions[0]!, id: 'due', date: lastMonth(), amount: 58_580 }]
      await seed(page, data)
      await openMoney(page, '資産')
      await asset(page, 'ひかり銀行').click()
      await field(page, '今の残高 (円)').fill('50000')
      await save(page).click()
      await openMoney(page, 'カード')
      await expect(page.locator('.bank', { hasText: 'ひかり銀行' })).toContainText('引き落としに ¥8,580 足りません')
    })

    test('共同口座への入金は収支に数えず、残高だけを動かす', async ({ page }) => {
      const before = await left(page).textContent()
      await openMoney(page, '資産')
      for (const [from, amount] of [['ひかり銀行', '30000'], ['家族の口座、現金など', '20000']] as const) {
        await asset(page, 'みどり銀行').click()
        await page.getByRole('button', { name: 'この口座への入金を記録する' }).click()
        await sheet(page).getByRole('button', { name: from }).click()
        await field(page, '金額 (円)').fill(amount)
        await sheet(page).getByRole('button', { name: '記録する' }).click()
        await closed(page)
      }
      await expect(asset(page, 'みどり銀行')).toContainText('¥177,480')
      await expect(asset(page, 'ひかり銀行')).toContainText('¥210,000')
      await openTab(page, 'ホーム')
      await expect(left(page)).toHaveText(before!)
    })

    test('「記録する」を連打しても 1 件だけ記録する', async ({ page }) => {
      await page.getByRole('button', { name: '記録', exact: true }).click()
      await page.keyboard.type('555')
      await page.evaluate(() => {
        const go = document.querySelector<HTMLElement>('.record .go')!
        for (let i = 0; i < 3; i++) go.click()
      })
      await expect(page.locator('.row', { hasText: '¥555' })).toHaveCount(1)
      await page.waitForTimeout(200)
      await expect(page.locator('.row', { hasText: '¥555' })).toHaveCount(1)
    })

    test('金額なしでは記録できず、桁は 8 桁まで。途中でやめた金額は残らない', async ({ page }) => {
      const plus = page.getByRole('button', { name: '記録', exact: true })
      await plus.click()
      await page.keyboard.type('000')
      await expect(page.getByRole('button', { name: '記録する' })).toBeDisabled()
      await page.keyboard.type('99999999999999')
      await expect(page.getByRole('status', { name: '金額' })).toHaveText('¥99,999,999')
      expect(await noOverflow(page)).toBe(true)
      await page.getByRole('button', { name: '記録をやめる' }).click()
      await plus.click()
      await expect(page.getByRole('status', { name: '金額' })).toHaveText('¥0')
    })

    test('予算を大きく超えたら、超えた額を示す', async ({ page }) => {
      await record(page, 300_000)
      await expect(page.locator('.mid')).toContainText('予算を超えた金額')
      await expect(left(page)).toHaveText('¥137,600')
      await expect(page.locator('.pill')).toContainText('超過')
    })

    test('先月を見ている間は今週の支出を出さず、今月へ戻れる', async ({ page }) => {
      await page.getByRole('button', { name: /月を選ぶ$/ }).click()
      await sheet(page).locator('.six button').nth(4).click()
      await closed(page)
      await expect(page.locator('.week')).toHaveCount(0)
      await page.getByRole('button', { name: '今月に戻る' }).click()
      await expect(page.locator('.week')).toBeVisible()
    })

    test('資産をすべて外しても、追加し直せる', async ({ page }) => {
      await openMoney(page, '資産')
      for (const name of ['ひかり銀行', 'みどり銀行', 'NISA', '持ち株会']) {
        await asset(page, name).click()
        await page.getByRole('button', { name: '一覧から外す' }).click()
        await closed(page)
      }
      await asset(page, 'コード決済').waitFor()
      await page.getByRole('button', { name: '資産を追加', exact: true }).click()
      await page.getByRole('button', { name: 'NISA' }).click()
      await field(page, '今の評価額 (円)').fill('10000')
      await addForm(page).click()
      await expect(asset(page, 'NISA')).toContainText('¥10,000')
    })

    test('貯金が割り当て額より少なくなったら知らせる', async ({ page }) => {
      await openMoney(page, '資産')
      await asset(page, 'ひかり銀行').click()
      await field(page, '今の残高 (円)').fill('0')
      await save(page).click()
      await openMoney(page, '目標')
      await expect(page.getByText('割り当てに足りない貯金')).toBeVisible()
    })

    for (const [value, ok] of [['-500', false], ['abc', false], ['１２３４５', true], ['1,234,567', true], ['¥5000', true], ['12.5', false], ['99999999999999', false], ['9999999999', true]] as const)
      test(`評価額に「${value}」を入れる`, async ({ page }) => {
        await openMoney(page, '資産')
        await asset(page, 'NISA').click()
        await field(page, '今の評価額 (円)').fill(value)
        if (!ok) return expect(save(page)).toBeDisabled()
        await save(page).click()
        await closed(page)
        expect(await noOverflow(page)).toBe(true)
        await openTab(page, 'ホーム')
        expect(await noOverflow(page)).toBe(true)
      })

    test('目標の割り当て、上限、取りやめ、取り消し', async ({ page }) => {
      await openMoney(page, '目標')
      const cat = page.locator('.tank', { hasText: '猫' })
      await cat.click()
      await page.getByRole('button', { name: '¥10,000 入れる' }).click()
      await save(page).click()
      await expect(cat).toContainText('¥72,000')
      await closed(page)
      await cat.click()
      await field(page, '割り当てる貯金 (円)').fill('9,000,000')
      await expect(save(page)).toBeDisabled()
      await page.keyboard.press('Escape')
      await closed(page)
      for (const name of ['車', '猫']) {
        await page.locator('.tank', { hasText: name }).click()
        await page.getByRole('button', { name: 'この目標をやめる' }).click()
        await closed(page)
      }
      await expect(page.getByText('目標はまだありません')).toBeVisible()
      await undo(page)
      await expect(cat).toHaveCount(1)
    })

    test('途中で追加をやめたら、何も残らない', async ({ page }) => {
      for (const [tab, label, kind, rows] of [['目標', '目標を追加', '旅行', '.tank'], ['資産', '資産を追加', 'NISA', '.list .item'], ['カード', '支払い方法を追加', 'デビット', '.wal .face']] as const) {
        await openMoney(page, tab)
        const before = await page.locator(rows).count()
        await page.getByRole('button', { name: label, exact: true }).click()
        await sheet(page).getByRole('button', { name: kind }).click()
        await page.keyboard.press('Escape')
        await closed(page)
        await expect(page.locator(rows)).toHaveCount(before)
      }
    })

    test('取り消しは、別の変更を巻き戻さない', async ({ page }) => {
      await record(page, 700)
      await openMoney(page, '目標')
      await page.locator('.tank', { hasText: '車' }).click()
      await page.getByRole('button', { name: '¥10,000 入れる' }).click()
      await save(page).click()
      await expect(page.locator('.tank', { hasText: '車' })).toContainText('¥230,000')
      await closed(page)
      await undo(page)
      await expect(page.locator('.tank', { hasText: '車' })).toContainText('¥220,000')
      await openTab(page, 'ホーム')
      await expect(page.locator('.row', { hasText: '¥700' })).toHaveCount(1)
    })

    test('ローンの 2 つの計画が混ざらず、開き直しても残る', async ({ page }) => {
      await openMoney(page, '返済')
      const extra = page.getByRole('slider', { name: '毎月の追加' })
      await extra.fill('50000')
      await page.getByRole('button', { name: '車のローン', exact: true }).click()
      await expect(extra).toHaveValue('10000')
      await page.getByRole('button', { name: '住宅ローン', exact: true }).click()
      await expect(extra).toHaveValue('50000')
      await page.waitForTimeout(600)
      await page.reload()
      await openMoney(page, '返済')
      await expect(extra).toHaveValue('50000')
      await page.getByRole('button', { name: '毎月の追加を ¥1,000 増やす' }).click()
      await expect(extra).toHaveValue('51000')
    })

    test('ボーナス返済を付けると早く終わり、月を選ばないと保存できない', async ({ page }) => {
      await openMoney(page, '返済')
      await page.getByRole('button', { name: '車のローン', exact: true }).click()
      const facts = page.locator('.facts')
      const before = await facts.textContent()
      await page.getByRole('button', { name: /条件を変える/ }).click()
      await sheet(page).getByRole('button', { name: 'あり' }).click()
      await expect(save(page)).toBeDisabled()
      await field(page, 'ボーナス月に上乗せする額 (1 回、円)').fill('50000')
      for (const m of ['6月', '12月']) await sheet(page).getByRole('button', { name: m, exact: true }).click()
      await expect(save(page)).toBeDisabled()
      for (const m of ['7月', '12月']) await sheet(page).getByRole('button', { name: m, exact: true }).click()
      await save(page).click()
      await expect(page.getByText('ボーナス返済 7月・12月に ¥50,000 を上乗せ')).toBeVisible()
      expect(await facts.textContent()).not.toBe(before)
    })

    test('ローンの極端な条件', async ({ page }) => {
      await openMoney(page, '返済')
      const edit = async (fields: Record<string, string>) => {
        await page.getByRole('button', { name: /条件を変える/ }).click()
        for (const [name, value] of Object.entries(fields)) await field(page, name).fill(value)
      }
      await edit({ '毎月の返済 (円)': '100' })
      await sheet(page).getByRole('button', { name: 'なし' }).click()
      await expect(save(page)).toBeDisabled()
      await page.keyboard.press('Escape')
      await closed(page)
      await edit({ '金利 (年 %)': '0' })
      await save(page).click()
      await closed(page)
      await expect(page.locator('.facts')).toContainText('¥0')
      await edit({ '今の残り (円)': '100000' })
      await save(page).click()
      await closed(page)
      const lump = page.getByRole('slider', { name: 'すぐにまとめて返す' })
      await expect(lump).toHaveAttribute('max', '100000')
      await lump.fill('100000')
      await expect(page.locator('.facts')).toContainText('今すぐ')
    })

    test('ローンを全部外しても、追加し直せる', async ({ page }) => {
      await openMoney(page, '返済')
      for (let i = 0; i < 2; i++) {
        await page.getByRole('button', { name: /条件を変える/ }).click()
        await page.getByRole('button', { name: '一覧から外す' }).click()
        await closed(page)
      }
      await page.getByRole('button', { name: 'ローンを追加する' }).click()
      await field(page, '名前').fill('あ')
      await field(page, '今の残り (円)').fill('100')
      await field(page, '金利 (年 %)').fill('1')
      await field(page, '毎月の返済 (円)').fill('100')
      await addForm(page).click()
      await expect(page.locator('.loan-head')).toContainText('あの残り')
    })

    test('支払い方法を 12 件に増やし、最後の 1 件は終了できない', async ({ page }) => {
      test.slow()
      await openMoney(page, 'カード')
      for (let i = 0; i < 7; i++) {
        await page.getByRole('button', { name: '支払い方法を追加', exact: true }).click()
        await sheet(page).getByRole('button', { name: '現金' }).click()
        await field(page, '名前').fill(`追加 ${i}`)
        await addForm(page).click()
        await closed(page)
      }
      const faces = page.locator('.wal .face')
      await expect(faces).toHaveCount(12)
      for (let i = 12; i > 1; i--) {
        await page.locator('.wal .face[aria-pressed=true]').click({ position: { x: 60, y: 20 } })
        await page.getByRole('button', { name: '使うのを終了する' }).click()
        await closed(page)
        await expect(faces).toHaveCount(i - 1)
      }
      await faces.click()
      await expect(page.getByRole('button', { name: '使うのを終了する' })).toBeDisabled()
    })

    test('名前に HTML や長い文字を入れても安全で、はみ出さない', async ({ page }) => {
      await openMoney(page, '目標')
      await page.locator('.tank', { hasText: '猫' }).click()
      await field(page, '名前').fill('<img src=x onerror=a>')
      await save(page).click()
      await expect(page.locator('.tank', { hasText: '<img' })).toBeVisible()
      await expect(page.locator('main img')).toHaveCount(0)
      expect(await noOverflow(page)).toBe(true)
    })

    test('シートを連打しても 1 枚だけ開き、後ろは操作できない', async ({ page }) => {
      await openMoney(page, '目標')
      await page.evaluate(() => {
        const g = document.querySelector<HTMLElement>('.tank')!
        g.focus()
        g.click()
        g.click()
      })
      await expect(sheet(page)).toHaveCount(1)
      expect(await page.locator('.app').evaluate((e: HTMLElement) => e.inert)).toBe(true)
      // 先頭から逆へ進むと末尾に移り、シートの外へは出ない
      await expect(sheet(page).getByRole('button', { name: '閉じる' })).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(page.getByRole('button', { name: 'この目標をやめる' })).toBeFocused()
      await page.keyboard.press('Escape')
      await closed(page)
      await expect(page.locator('.tank').first()).toBeFocused()
    })

    test('端末の「戻る」は、シート、画面の順に閉じる', async ({ page }) => {
      await openMoney(page, '目標')
      await page.locator('.tank').first().click()
      await expect(sheet(page)).toHaveCount(1)
      await page.waitForTimeout(50)
      await page.evaluate(() => history.back())
      await closed(page)
      await expect(page.getByRole('heading', { name: 'お金', exact: true })).toBeVisible()
      await page.waitForTimeout(300)
      await page.evaluate(() => history.back())
      await expect(page.locator('.dial')).toBeVisible()
    })

    test('タブを速く 20 回切り替えても崩れない', async ({ page }) => {
      for (let i = 0; i < 20; i++) await openTab(page, i % 2 ? 'ホーム' : 'お金')
      await expect(page.locator('.tabs [aria-current]')).toHaveText('ホーム')
      await expect(page.locator('.dial')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'お金', exact: true })).toBeHidden()
    })
  })

const lastMonth = () => {
  const d = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-10`
}
