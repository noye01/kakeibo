import { describe, expect, it } from 'vitest'
import { guessCategory, merchantKeyOf } from '../src/domain/merchant'
import { parseNotice, type RawNotice } from '../src/domain/notice'

const PAYPAY = 'jp.ne.paypay.android.app'
const VPASS = 'com.smbc_card.vpass'
const postedAt = new Date(2026, 11, 20, 12, 34).getTime()
const notice = (p: Partial<RawNotice>): RawNotice => ({ id: 'n', packageName: PAYPAY, title: '', text: '', postedAt, ...p })

// 文面は架空。実機で確認した文面が得られたら、値を伏せて追加する
describe('parseNotice', () => {
  it('PayPay: 項目名付きの通知', () => {
    expect(parseNotice(notice({ title: '取引が完了しました', text: '金額:1,234円\n店舗名:テスト食堂 本店\n取引番号:0123ABC' }))).toMatchObject({
      source: 'paypay-notice', sourceKey: '0123ABC', date: '2026-12-20', amount: 1234, merchant: 'テスト食堂 本店',
    })
  })

  it('PayPay: 店名と金額が文中にある通知', () => {
    expect(parseNotice(notice({ title: 'PayPay', text: 'テストストアで580円の支払いが完了しました。' }))).toMatchObject({
      amount: 580, merchant: 'テストストア',
    })
  })

  it('店名が無くても金額を読み取る', () => {
    expect(parseNotice(notice({ title: '支払い完了', text: '¥2,000 の支払いが完了しました' }))).toMatchObject({ amount: 2000, merchant: '' })
  })

  it('三井住友カード: 利用日は通知日より優先する', () => {
    expect(
      parseNotice(notice({ packageName: VPASS, title: 'ご利用のお知らせ', text: '利用日:2026/12/18 09:10\nご利用先店名:テストマート\n利用取引:買物\n利用金額:3,456円' })),
    ).toMatchObject({ source: 'smbc-vpass-notice', date: '2026-12-18', amount: 3456, merchant: 'テストマート' })
  })

  // 形は実機で確認したもの。値は架空
  it.each(['　', '\n'])('三井住友カード: 「◇項目：値」を並べた通知 (区切り %j)', (sep) => {
    const text = ['◇ご利用カード：テストシルバーＪＣＢ（Ｘ）', '◇日時：2026/12/18 09:10', '◇利用先：テストマートＡ', '◇金額：1,500円'].join(sep)
    expect(parseNotice(notice({ packageName: VPASS, title: 'ご利用のお知らせ', text }))).toMatchObject({
      date: '2026-12-18', amount: 1500, merchant: 'テストマートA', cardName: 'テストシルバーJCB(X)',
    })
  })

  it.each([
    ['チャージ', '10,000円のチャージが完了しました'],
    ['送金', '1,000円を送りました。取引が完了しました'],
    ['受け取り', '1,000円を受け取りました'],
    ['返金', '500円の返金が完了しました'],
    ['利用不可', 'カードをご利用できませんでした。利用金額:500円'],
    ['広告', '今だけ最大1,000円が当たるキャンペーン'],
  ])('支出として扱わない: %s', (_, text) => {
    expect(parseNotice(notice({ text }))).toBeNull()
  })

  it('店名に含まれる語では除外しない', () => {
    expect(parseNotice(notice({ title: '取引が完了しました', text: '金額:300円\n店舗名:チャージカフェ' }))).toMatchObject({ amount: 300, merchant: 'チャージカフェ' })
  })

  it('金額を特定できない支払いは amount が null', () => {
    expect(parseNotice(notice({ text: '支払いが完了しました。500円の店で30円引き' }))?.amount).toBeNull()
    expect(parseNotice(notice({ text: '支払いが完了しました。100円クーポンをプレゼント' }))?.amount).toBeNull()
  })

  // 形は実機で確認したもの。値は架空
  const mail = (text: string, title = 'smbc-debit@smbc-card.com') => parseNotice(notice({ packageName: 'com.microsoft.office.outlook', title, text }))
  const head = 'いつもＯｌｉｖｅフレキシブルペイをご利用頂きありがとうございます。 お客様のカードご利用内容（デビットモード）をお知らせいたします。 '

  it('デビットの利用のメール: 途中で切れても同じ支払いとして扱う', () => {
    const items = '◇利用日 ：2026/12/18 09:10:11 ◇利用先 ：iDデビット ◇利用金額：1,500円'
    const full = mail(`${head}${items} ◇承認番号：000000 ※返金や取消の注意書き`)
    expect(full).toMatchObject({ source: 'smbc-debit-mail', date: '2026-12-18', amount: 1500, merchant: 'iDデビット', cardName: 'Olive/デビット' })
    expect(mail(head + items)?.sourceKey).toBe(full?.sourceKey)
    expect(mail(`${head}◇利用日 ：2026/12/18 09:10:11 ◇利用先 ：iDデ`)).toMatchObject({ sourceKey: full?.sourceKey, amount: null })
  })

  it('Outlook のほかのメールは使わない', () => {
    expect(mail(`${head}◇利用日 ：2026/12/18 09:10:11 ◇利用金額：1,500円`, '友人')).toBeNull()
    expect(mail('利用金額:1,500円 のお支払いが完了しました')).toBeNull()
  })

  it('対象外のアプリは無視する', () => {
    expect(parseNotice(notice({ packageName: 'com.example', text: '金額:100円 支払いが完了しました' }))).toBeNull()
  })
})

describe('merchantKeyOf', () => {
  it('表記ゆれと支店名を除く', () => {
    expect(merchantKeyOf('セブン-イレブン 丸の内店')).toBe(merchantKeyOf('セブン‐イレブン 渋谷店'))
    expect(merchantKeyOf('abc mart')).toBe('ABCMART')
  })
  it('店を特定できない名称は空にする', () => {
    expect(merchantKeyOf('iDデビット')).toBe('')
    expect(merchantKeyOf('Visa加盟店')).toBe('')
    expect(merchantKeyOf('')).toBe('')
  })
  it('初期推定は長音記号や記号の有無に影響されない', () => {
    expect(guessCategory(merchantKeyOf('スーパーさくら'))).toBe('cat-food')
    expect(guessCategory(merchantKeyOf('ファミリーマート 丸の内店'))).toBe('cat-food')
    expect(guessCategory(merchantKeyOf('知らない店'))).toBe('cat-other-ex')
  })
})
