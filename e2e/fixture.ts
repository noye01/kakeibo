import type { Page } from '@playwright/test'

/** 架空の家計。日付は実行した日を基準にする */
export const household = () => {
  const now = new Date()
  const iso = (days: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const base = { updatedAt: 1, deletedAt: null }
  const account = (id: string, kind: string, name: string, more = {}) => ({ id, kind, name, format: null, lastImportedOn: null, ...base, ...more })
  const card = { closingDay: 31, paymentDay: 26, paymentMonthOffset: 1, annualFee: 0, feeMonth: 1, pointRateBp: 0, target: null, noticeSource: null }
  const tx = (id: string, days: number, amount: number, categoryId: string, accountId: string, memo: string, more = {}) =>
    ({ id, date: iso(days), type: 'expense', amount, categoryId, memo, accountId, createdAt: 1000 - days, ...base, ...more })
  const snap = (accountId: string, days: number, amount: number) => ({ id: `s-${accountId}-${days}`, accountId, date: iso(days), amount, source: 'manual', updatedAt: 1 })
  return {
    accounts: [
      account('a1', 'bank', 'ひかり銀行'), account('a2', 'bank', 'みどり銀行'), account('a3', 'securities', 'NISA', { principal: 1_100_000 }), account('a4', 'stock', '持ち株会', { principal: 700_000 }),
      account('m1', 'card', 'カード A', { linkedAccountId: 'a1', card }), account('m2', 'card', 'カード B', { linkedAccountId: 'a2', card }),
      account('m3', 'debit', 'デビット', { linkedAccountId: 'a2' }), account('m4', 'emoney', 'コード決済', { linkedAccountId: 'm2' }), account('m5', 'touch', 'タッチ', { linkedAccountId: 'm1' }),
    ],
    balanceSnapshots: [
      ...[170, 110, 50, 1].map((d, i) => snap('a1', d, 180_000 + i * 20_000)), snap('a2', 1, 133_900), snap('a3', 100, 1_180_000), snap('a3', 40, 1_250_000), snap('a3', 2, 1_284_000), snap('a4', 2, 642_000), snap('m4', 2, 5_000),
    ],
    transactions: [
      tx('t1', 0, 3280, 'cat-food', 'm1', '架空スーパー'), tx('t2', 0, 420, 'cat-transport', 'm4', '電車'), tx('t3', 0, 1980, 'cat-leisure', 'm2', '書店'),
      tx('t4', 0, 12_800, 'cat-daily', 'm1', ''), tx('t5', 0, 6420, 'cat-medical', 'a2', '薬局', { viaAccountId: 'm3' }), tx('t6', 0, 8600, 'cat-utility', 'm1', '電気'), tx('t7', 0, 4100, 'cat-telecom', 'm2', '通信'),
      tx('t8', 40, 58_580, 'cat-food', 'm1', '先月の食費'), tx('t9', 42, 9600, 'cat-daily', 'm2', '先月の日用品'),
    ],
    budgets: [{ id: 'b1', fromMonth: '2020-01', amount: 200_000, updatedAt: 1 }],
    savingGoals: [
      { id: 'g1', name: '車', icon: 'car', targetAmount: 1_200_000, currentAmount: 220_000, monthlyAmount: 40_000, ...base },
      { id: 'g2', name: '猫', icon: 'cat', targetAmount: 150_000, currentAmount: 62_000, monthlyAmount: 8000, ...base },
    ],
    loans: [
      { id: 'l1', name: '住宅ローン', balance: 24_500_000, balanceOn: iso(0), rateMilli: 900, monthlyPayment: 76_000, bonus: { amount: 100_000, months: [6, 12] }, extraMonthly: 10_000, lumpSum: 0, ...base },
      { id: 'l2', name: '車のローン', balance: 1_800_000, balanceOn: iso(0), rateMilli: 2900, monthlyPayment: 38_000, bonus: null, extraMonthly: 10_000, lumpSum: 0, ...base },
    ],
  }
}

/** 端末のデータベースに直接入れて、開き直す */
export const seed = async (page: Page, data: Record<string, object[]> = household(), url = './'): Promise<void> => {
  await page.goto(url)
  await page.locator('.nav').waitFor()
  await page.evaluate(
    (stores) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kakeibo')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const t = open.result.transaction(Object.keys(stores), 'readwrite')
          for (const [name, rows] of Object.entries(stores)) for (const r of rows) t.objectStore(name).put(r)
          t.oncomplete = () => { open.result.close(); resolve() }
          t.onerror = () => reject(t.error)
        }
      }),
    data,
  )
  await page.reload()
  await page.locator('.nav').waitFor()
}

export const openTab = (page: Page, name: 'ホーム' | 'お金') => page.locator('.tabs').getByRole('button', { name }).click()
export const openMoney = async (page: Page, name: '資産' | 'カード' | '目標' | '返済') => {
  await openTab(page, 'お金')
  await page.getByRole('group', { name: 'お金の種類' }).getByRole('button', { name }).click()
}
/** 電卓の代わりに、数字キーで金額を入れる */
export const record = async (page: Page, amount: number | string, memo = ''): Promise<void> => {
  await page.getByRole('button', { name: '記録', exact: true }).click()
  await page.keyboard.type(String(amount))
  if (memo) await page.getByRole('textbox', { name: 'メモ' }).fill(memo)
  await page.getByRole('button', { name: '記録する' }).click()
}
export const noOverflow = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** はみ出し、金額の折り返し、小さすぎるボタン、名前のない操作を探す */
export const problems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const name = (e: Element) => `${e.tagName}.${e.getAttribute('class') ?? ''} ${e.textContent!.trim().slice(0, 20)}`
    const root = document.querySelector('.sheet') ?? document.body
    const visible = (e: Element) => e.getClientRects().length > 0 && !e.closest('.sr-only, [inert]')
    if (document.documentElement.scrollWidth > window.innerWidth) out.push('横にはみ出す')
    for (const e of root.querySelectorAll('*')) {
      if (!visible(e) || e.closest('.car, .pay, .quick, svg, .pill, .glass, .w')) continue
      if (e.getBoundingClientRect().right > window.innerWidth + 1) out.push(`はみ出し: ${name(e)}`)
    }
    for (const e of root.querySelectorAll('.n')) {
      if (visible(e) && e.children.length === 0 && e.tagName !== 'INPUT' && e.getClientRects().length === 1 && (e as HTMLElement).offsetHeight > parseFloat(getComputedStyle(e).fontSize) * 2.1) out.push(`折り返し: ${name(e)}`)
      if (visible(e) && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push(`切れる: ${name(e)}`)
    }
    for (const e of root.querySelectorAll('button, a, summary, select, input:not([type=file]), label.file, label.file-button')) {
      if (!visible(e)) continue
      const r = e.getBoundingClientRect()
      if (r.width < 47.5 || r.height < 47.5) {
        if (!e.closest('.week, .six, .pay-bars')) out.push(`小さい ${Math.round(r.width)}x${Math.round(r.height)}: ${name(e)}`)
      }
      const label = e.getAttribute('aria-label') || e.textContent!.trim() || (e as HTMLInputElement).labels?.[0]?.textContent || e.getAttribute('placeholder')
      if (!label) out.push(`名前なし: ${name(e)}`)
    }
    // 一番下まで送ったとき、下のバーに隠れない
    window.scrollTo(0, 1e6)
    const last = [...document.querySelectorAll('main > section:not([hidden])')].at(-1)!.getBoundingClientRect()
    if (!document.querySelector('.sheet') && last.bottom > document.querySelector('.nav')!.getBoundingClientRect().top) out.push('下端がバーに隠れる')
    return [...new Set(out)]
  })
