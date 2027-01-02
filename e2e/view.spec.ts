import { expect, test, type Page } from '@playwright/test'
import { openMoney, openTab, seed } from './fixture'

const MONEY = ['資産', 'カード', '目標', '返済'] as const

test('タブを切り替えても、ちらつかない', async ({ page }) => {
  await seed(page)
  await page.evaluate(() => {
    const log: string[] = []
    Object.assign(window, { frames: log })
    /** 親をたどり、実際に見える濃さを求める */
    const opacity = (e: Element | null): number => (e ? Number(getComputedStyle(e).opacity) * opacity(e.parentElement) : 1)
    const check = () => {
      const shown = [...document.querySelectorAll('main > section:not([hidden])')]
      if (shown.length !== 1) log.push(`画面が ${shown.length} 個`)
      const blocks = [...document.querySelectorAll('main .tile, main .dial, main .face, main .tank, main .hd, .nav')].filter((e) => e.getClientRects().length > 0)
      if (blocks.length < 3) log.push('中身が空')
      for (const e of blocks) if (!e.closest(':disabled') && opacity(e) < 1) log.push(`透明 ${opacity(e)}: ${e.className}`)
      // 出たときに始まる動き。シートと通知だけに許す
      for (const a of document.getAnimations()) if (!(a instanceof CSSTransition) && a.playState === 'running') log.push(`動画: ${(a as CSSAnimation).animationName}`)
      requestAnimationFrame(check)
    }
    check()
  })
  for (let i = 0; i < 2; i++) {
    for (const tab of MONEY) {
      await openMoney(page, tab)
      await page.waitForTimeout(120)
    }
    await openTab(page, 'ホーム')
    await page.waitForTimeout(120)
  }
  expect(await page.evaluate(() => [...new Set((window as unknown as { frames: string[] }).frames)])).toEqual([])
})

/** 画面ごとに、開く手順 */
const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  ホーム: async () => {},
  ...Object.fromEntries(MONEY.map((t) => [t, (page: Page) => openMoney(page, t)])),
  記録: (page) => page.getByRole('button', { name: '記録', exact: true }).click(),
  履歴: (page) => page.getByRole('button', { name: 'すべて見る' }).click(),
  レポート: (page) => page.getByRole('button', { name: /レポートを開く/ }).click(),
  設定: (page) => page.getByRole('button', { name: '設定', exact: true }).click(),
  カードの詳細: async (page) => {
    await page.locator('.car .face').first().click()
    await page.getByRole('button', { name: '年会費・特典・目標を見る' }).click()
  },
  支払い方法のシート: (page) => page.locator('.car .face').first().click(),
  券面を選ぶ: async (page) => {
    await page.locator('.car .face').first().click()
    await page.getByRole('button', { name: '券面を選ぶ' }).click()
  },
  ローンのシート: async (page) => {
    await openMoney(page, '返済')
    await page.getByRole('button', { name: /条件を変える/ }).click()
  },
}

/** はみ出し、金額の折り返し、小さすぎるボタン、名前のない操作を探す */
const problems = (page: Page) =>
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
        if (!e.closest('.week, .six')) out.push(`小さい ${Math.round(r.width)}x${Math.round(r.height)}: ${name(e)}`)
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

for (const [width, height] of [[320, 568], [412, 860], [740, 360]] as const)
  test(`幅 ${width} の各画面で、はみ出しや小さすぎるボタンがない`, async ({ page }) => {
    // 画面の数だけ読み込み直すため、CI の WebKit では 30 秒に収まらない
    test.slow()
    await page.setViewportSize({ width, height })
    await seed(page)
    const found: Record<string, string[]> = {}
    for (const [name, open] of Object.entries(SCREENS)) {
      await page.reload()
      await page.locator('.nav').waitFor()
      await open(page)
      await page.waitForTimeout(500)
      const list = await problems(page)
      if (list.length > 0) found[name] = list
    }
    expect(found).toEqual({})
  })
