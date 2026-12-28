import { expect, test } from '@playwright/test'

const csv = (...lines: string[]) => ({ name: 'meisai.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n')) })

test('口座を登録し、明細 CSV を取り込んで振替を確認する', async ({ page }) => {
  await page.goto('./')
  await page.locator('.tabbar').getByRole('button', { name: '口座' }).click()
  await page.getByRole('textbox', { name: '口座の名前' }).fill('テスト銀行')
  await page.getByRole('button', { name: '追加' }).click()

  const file = page.getByLabel('明細 CSV を取り込む')
  await file.setInputFiles(csv(
    '年月日,お引出し,お預入れ,お取り扱い内容,残高',
    '2026/12/3,"1,200",,テスト商店,"98,800"',
    '2026/12/4,"30,000",,ホカノカード,"68,800"',
  ))
  await expect(page.locator('.preview')).toContainText('-¥1,200')
  await page.getByRole('button', { name: '2 件を取り込む' }).click()
  await expect(page.getByRole('status')).toContainText('新規 1 件')
  await expect(page.getByRole('status')).toContainText('確認待ち 1 件')
  await expect(page.locator('.account-list')).toContainText('¥68,800')

  // 2 回目は形式の確認なしで、増えた分だけを取り込む
  await file.setInputFiles(csv(
    '年月日,お引出し,お預入れ,お取り扱い内容,残高',
    '2026/12/3,"1,200",,テスト商店,"98,800"',
    '2026/12/4,"30,000",,ホカノカード,"68,800"',
    '2026/12/5,800,,テスト商店,"68,000"',
  ))
  await expect(page.getByRole('status')).toContainText('新規 1 件')
  await expect(page.getByRole('status')).toContainText('取り込み済み 2 件')

  await page.locator('.tabbar').getByRole('button', { name: '入力' }).click()
  await page.getByRole('button', { name: '振替にする' }).click()
  await expect(page.getByRole('button', { name: '振替にする' })).toHaveCount(0)
  await page.locator('.tabbar').getByRole('button', { name: '口座' }).click()
  await page.getByText('収支に含めない振替').click()
  await expect(page.getByText('テスト銀行 → 現金・その他')).toBeVisible()
})
