import { expect, test } from '@playwright/test'
import { openMoney, openTab } from './fixture'

const csv = (...lines: string[]) => ({ name: 'meisai.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n')) })

test('口座を追加し、明細 CSV を取り込んで振替を確認する', async ({ page }) => {
  await page.goto('./')
  await openMoney(page, '資産')
  await page.getByRole('button', { name: '資産を追加する' }).click()
  await page.getByRole('button', { name: '銀行の貯金' }).click()
  await page.getByRole('textbox', { name: '名前' }).fill('テスト銀行')
  await page.getByRole('textbox', { name: '今の残高 (円)' }).fill('100000')
  await page.getByRole('dialog').getByRole('button', { name: '追加する' }).click()
  await page.getByRole('button', { name: /^テスト銀行/ }).click()

  const sheet = page.getByRole('dialog', { name: 'テスト銀行' })
  const file = page.getByLabel('明細 CSV を取り込む')
  const year = new Date().getFullYear() - 1
  const rows = [
    '年月日,お引出し,お預入れ,お取り扱い内容,残高',
    `${year}/12/3,"1,200",,テスト商店,"98,800"`,
    `${year}/12/4,"30,000",,ホカノカード,"68,800"`,
  ]
  await file.setInputFiles(csv(...rows))
  await expect(page.locator('.preview')).toContainText('-¥1,200')
  await page.getByRole('button', { name: '2 件を取り込む' }).click()
  await expect(sheet.locator('.flash')).toContainText('新規 1 件')
  await expect(sheet.locator('.flash')).toContainText('確認待ち 1 件')

  // 2 回目は形式の確認なしで、増えた分だけを取り込む
  await file.setInputFiles(csv(...rows, `${year}/12/5,800,,テスト商店,"68,000"`))
  await expect(sheet.locator('.flash')).toContainText('新規 1 件')
  await expect(sheet.locator('.flash')).toContainText('取り込み済み 2 件')
  await page.keyboard.press('Escape')

  await openTab(page, 'ホーム')
  await page.getByRole('button', { name: /^確認待ち \d+ 件/ }).click()
  await page.getByRole('button', { name: '振替にする' }).click()
  await expect(page.getByRole('button', { name: '振替にする' })).toHaveCount(0)
  await openMoney(page, '資産')
  await page.getByText('収支に含めない振替').click()
  await expect(page.getByText('テスト銀行 → 現金・その他')).toBeVisible()
})
