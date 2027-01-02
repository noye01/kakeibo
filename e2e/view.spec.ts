import { expect, test, type Page } from '@playwright/test'
import { openMoney, openTab, problems, seed } from './fixture'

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
