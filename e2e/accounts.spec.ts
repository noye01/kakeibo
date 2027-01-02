import { expect, test } from '@playwright/test'
import { household, noOverflow, openMoney, openTab, seed } from './fixture'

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

test('券面を、近い色か実物の画像に変える', async ({ page }) => {
  await seed(page)
  const face = page.locator('.car .face').first()
  const open = async () => {
    await face.click()
    await page.getByRole('button', { name: '券面を選ぶ' }).click()
  }
  const background = () => face.locator('.plate').evaluate((e) => getComputedStyle(e).backgroundImage)
  await open()
  await page.getByRole('button', { name: 'ゴールド', exact: true }).click()
  await page.getByRole('button', { name: '保存する' }).click()
  await expect.poll(background).toContain('rgb(224, 198, 132)')

  // 縦長の画像を横に倒し、左右の色で向きを確かめる
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 404, height: 640 })
    const x = c.getContext('2d')!
    x.fillStyle = '#f00'; x.fillRect(0, 0, 404, 320)
    x.fillStyle = '#00f'; x.fillRect(0, 320, 404, 320)
    return c.toDataURL('image/png').split(',')[1]!
  })
  await open()
  const input = page.getByLabel('券面の画像')
  await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect(page.getByRole('alert')).toContainText('開けません')
  await input.setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  const crop = page.locator('.face-view canvas')
  const ends = () => crop.evaluate((c: HTMLCanvasElement) => [20, 620].map((x) => [...c.getContext('2d')!.getImageData(x, 200, 1, 1).data.slice(0, 3)].join()))
  await expect.poll(ends).toEqual(['255,0,0', '0,0,255'])
  await page.getByRole('button', { name: '回す' }).click()
  await page.getByRole('button', { name: '回す' }).click()
  await expect.poll(ends).toEqual(['0,0,255', '255,0,0'])
  // 左右の色をまたいで囲むと、中は混ざった色になる。写真を動かしても、隠した所は付いてくる
  await page.getByRole('button', { name: '番号を隠す' }).click()
  // ボタンを押すときの自動スクロールで画像が画面の外に出ると、なぞる操作が届かない
  await crop.scrollIntoViewIfNeeded()
  const box = (await crop.boundingBox())!
  const middle = () => crop.evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(320, 200, 1, 1).data.slice(0, 3)])
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 4 })
  await page.mouse.up()
  const mixed = ([r, , b]: number[]) => r! > 40 && r! < 215 && b! > 40 && b! < 215
  await expect.poll(async () => mixed(await middle())).toBe(true)
  await page.getByRole('button', { name: '回す' }).click()
  await expect.poll(async () => mixed(await middle())).toBe(true)
  await page.getByRole('button', { name: '隠した所を戻す' }).click()
  await expect.poll(async () => mixed(await middle())).toBe(false)
  await page.getByRole('button', { name: '保存する' }).click()
  await expect.poll(background).toContain('data:image/jpeg')
  await page.getByRole('button', { name: '取り消す' }).click()
  await expect.poll(background).toContain('rgb(224, 198, 132)')
})

test.describe('APK に同梱した券面', () => {
  // APK では Service Worker を使わない。WebKit では、Service Worker を通る通信をテストで差し替えられない
  test.use({ serviceWorkers: 'block' })

  test('Android 版: 同梱した券面を、まだ選んでいないカードにだけ割り当てる', async ({ page }) => {
    await seed(page)
    const face = page.locator('.car .face').first()
    const name = (await face.locator('strong').textContent())!
    const photo = (await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 64, height: 40 })
      c.getContext('2d')!.fillRect(0, 0, 64, 40)
      return c.toDataURL('image/jpeg')
    }))
    await page.route('**/faces.json', (r) => r.fulfill({ json: [{ name: '見本の券面', photo, kinds: ['card', 'debit', 'emoney', 'touch'], patterns: [`^${name}$`] }] }))
    await page.addInitScript(() => Object.assign(window, { KakeiboNative: { pendingNotices: () => '[]', hasNoticeAccess: () => true, takePairingLink: () => '' } }))
    await page.reload()
    const background = () => face.locator('.plate').evaluate((e) => getComputedStyle(e).backgroundImage)
    await expect.poll(background).toContain('data:image/jpeg')
    // 色に変えたら、次の起動でも戻さない
    await face.click()
    await page.getByRole('button', { name: '券面を選ぶ' }).click()
    await expect(page.getByRole('button', { name: '見本の券面' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'ゴールド', exact: true }).click()
    await page.getByRole('button', { name: '保存する' }).click()
    await expect.poll(background).toContain('rgb(224, 198, 132)')
    await page.reload()
    await expect(face).toBeVisible()
    await page.waitForTimeout(500)
    expect(await background()).toContain('rgb(224, 198, 132)')
  })

  test('Android 版: 用意したカードをまとめて追加し、直したり削除したりできる', async ({ page }) => {
    const method = (id: string, name: string, kind: string, card?: object) => ({ id, name, kind, link: 'みほん', ...(card && { card }) })
    await page.route('**/faces.json', (r) => r.fulfill({ json: [
      { name: '兼用', photo: 'data:image/jpeg;base64,AAAA', kinds: ['card', 'debit'], patterns: ['みほん'], methods: [method('p1', 'みほん クレジット', 'card', { closingDay: 15, paymentDay: 10, paymentMonthOffset: 1 }), method('p2', 'みほん デビット', 'debit')] },
      { name: '単独', photo: 'data:image/jpeg;base64,BBBB', kinds: ['card'], patterns: ['架空'], methods: [method('p3', '架空カード', 'card', { closingDay: 20, paymentDay: 5, paymentMonthOffset: 1 })] },
    ] }))
    await page.addInitScript(() => Object.assign(window, { KakeiboNative: { pendingNotices: () => '[]', hasNoticeAccess: () => true, takePairingLink: () => '' } }))
    await page.goto('./')
    await openMoney(page, 'カード')
    const add = page.getByRole('button', { name: '件をまとめて追加する' })
    const faces = page.locator('.wal .face')
    await expect(page.locator('.prepared')).toContainText('15 日締め、翌月 10 日払い')
    // 2 回続けて押しても、二重に登録しない
    await add.evaluate((b: HTMLElement) => { b.click(); b.click() })
    await expect(faces).toHaveCount(3)
    // 名前や金額を、実物の画像に重ねない
    expect(await faces.evaluateAll((all) => all.flatMap((f) => {
      const p = f.querySelector('.plate')!.getBoundingClientRect()
      return [...f.querySelectorAll('strong, b, small')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > p.top && r.top < p.bottom }).map((e) => e.textContent)
    }))).toEqual([])
    await page.reload()
    await openMoney(page, 'カード')
    await expect(faces).toHaveCount(3)
    await expect(add).toHaveCount(0)

    const open = async (name: string) => {
      const face = faces.filter({ hasText: name })
      if ((await face.getAttribute('aria-pressed')) !== 'true') await face.click({ position: { x: 60, y: 20 } })
      await face.click({ position: { x: 60, y: 20 } })
    }
    await open('架空カード')
    await page.getByRole('button', { name: '名前や結び付け先を変える' }).click()
    await expect(page.getByLabel('引き落とし日')).toHaveValue('5')
    await page.getByRole('textbox', { name: '名前' }).fill('改名したもの')
    await page.getByLabel('引き落とし日').selectOption('10')
    await page.getByRole('button', { name: '保存する' }).click()
    await expect(faces.filter({ hasText: '改名したもの' })).toHaveCount(1)

    await open('みほん デビット')
    await page.getByRole('button', { name: '削除する' }).click()
    await expect(faces).toHaveCount(2)
    // 削除したものだけを、追加し直せる
    await page.getByRole('button', { name: '支払い方法を追加', exact: true }).click()
    await page.getByRole('button', { name: '1 件をまとめて追加する' }).click()
    await expect(faces).toHaveCount(3)
    await page.getByRole('button', { name: '取り消す' }).click()
    await expect(faces).toHaveCount(2)
  })
})

test('残高から支払うものは残高を大きく出し、手で直しても記録を増やさない', async ({ page }) => {
  await seed(page)
  await openMoney(page, 'カード')
  const sheet = page.getByRole('dialog', { name: 'コード決済' })
  const face = sheet.locator('.face')
  const open = async () => {
    const row = page.locator('.wal .face', { hasText: 'コード決済' })
    await row.click({ position: { x: 20, y: 20 } })
    if (!(await sheet.isVisible())) await row.click({ position: { x: 20, y: 20 } })
  }
  await open()
  await expect(face.locator('b')).toHaveText('¥4,580')
  await expect(face).toContainText('残高')
  await expect(face.locator('.one')).toHaveText(/^今月の利用額 ¥420、残高の確認は\d+月\d+日$/)
  await expect(face.getByText('残高から支払い')).toHaveCount(1)
  await sheet.getByRole('button', { name: '残高を直す' }).click()
  const input = page.getByRole('textbox', { name: '今の残高 (円)' })
  await input.fill('-1')
  await expect(page.getByRole('button', { name: '保存する' })).toBeDisabled()
  await input.fill('7300')
  await page.getByRole('button', { name: '保存する' }).click()
  await open()
  await expect(face.locator('b')).toHaveText('¥7,300')
  await expect(face.locator('.one')).toHaveText(/^今月の利用額 ¥420、残高の確認は\d+月\d+日$/)
})

test('カードが決まらなかった支払いは、支払い方法と費目を選んでから確認済みにする', async ({ page }) => {
  const data = household()
  const tx = { ...data.transactions[0]!, id: 'loose', amount: 1200, memo: 'Visa加盟店', accountId: undefined, unconfirmed: true }
  const item = {
    id: 'i1', source: 'smbc-vpass-notice', sourceKey: 'k', date: tx.date, amount: 1200, type: 'expense', merchant: 'Visa加盟店', suggestedCategoryId: 'cat-other-ex',
    status: 'accepted', mergedInto: null, transactionId: 'loose', groupId: null, rawText: '', updatedAt: 1,
  }
  await seed(page, { ...data, transactions: [tx], inboxItems: [item] } as unknown as Record<string, object[]>)
  await page.getByRole('button', { name: /^確認待ち 1 件/ }).click()
  const row = page.locator('.inbox li')
  await row.getByLabel('支払い方法').selectOption({ label: 'カード B' })
  await row.getByLabel('カテゴリ').selectOption({ label: '娯楽' })
  await expect(row.getByLabel('支払い方法')).toHaveValue('m2')
  expect(await noOverflow(page)).toBe(true)
  await row.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByText('確認が要るものはありません')).toBeVisible()
  await openMoney(page, 'カード')
  await expect(page.locator('.wal .face', { hasText: 'カード B' }).locator('b')).toHaveText('¥1,200')
})
