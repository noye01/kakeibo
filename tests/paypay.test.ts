import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository, type PayPayRecord } from '../src/db/repository'
import { accountBalance } from '../src/domain/accounts'
import { payPaySource, readPayPayScreen } from '../src/domain/paypay'
import type { TextBox } from '../src/domain/payslipPhoto'

const box = (text: string, x: number, y: number, height = 30): TextBox => ({ text, x, y, width: text.length * height * 0.8, height })
const NO = '01234567890123456789'
/** 並びは実物の画面と同じ。値は架空 */
const screen = (over: Record<string, string> = {}): TextBox[] => {
  const t = { clock: '9:41', shop: '架空ストア', date: '2027年2月10日 12時34分', big: '1,230', state: '支払い完了', total: '1,230円', method: 'PayPay残高', no: NO, ...over }
  return [
    box(t.clock, 80, 70, 34), box('5G+', 780, 70, 36), box('78', 930, 70, 28), box('KAKU', 90, 390, 14),
    box(t.shop, 210, 350, 46), box(`${t.shop} 本店`, 210, 410, 32), box(t.date, 80, 500, 32), box(t.big, 80, 560, 110), box('円', 480, 600, 60), box(t.state, 125, 710, 40),
    box('PayPay残高', 80, 970), box(t.total, 860, 970), box('PayPayマネー', 115, 1020), box(t.total, 860, 1020),
    box('支払い合計', 80, 1090, 34), box(t.total, 830, 1090, 34), box('取引番号', 80, 1180), box(t.no, 610, 1180), box('支払い方法', 80, 1290), box(t.method, 830, 1290),
    box('458 pt', 180, 1700, 60), box('/ 100,000円', 610, 2130),
  ].filter((b) => b.text !== '')
}

describe('readPayPayScreen', () => {
  it('残高での支払いを読む', () => {
    expect(readPayPayScreen(screen())).toEqual({
      kind: 'payment', no: NO, date: '2027-02-10', at: new Date(2027, 1, 10, 12, 34).getTime(), amount: 1230, merchant: '架空ストア', source: 'balance',
    })
  })
  it('桁区切りの読み違いを補い、大きい額と合計が食い違えば額を空にする', () => {
    expect(readPayPayScreen(screen({ big: '1.230' }))?.amount).toBe(1230)
    expect(readPayPayScreen(screen({ big: '7,230' }))?.amount).toBeNull()
  })
  it('詳細を閉じた画面でも、大きい額を読む', () => {
    const closed = screen().filter((b) => b.y < 900)
    expect(readPayPayScreen(closed)).toMatchObject({ amount: 1230, no: '', source: null })
  })
  it('返金や、PayPay でない画面は使わない', () => {
    expect(readPayPayScreen(screen({ state: '返金完了' }))).toBeNull()
    expect(readPayPayScreen([box('設定', 80, 100)])).toBeNull()
  })
  it('残高とカードを見分ける', () => {
    expect(payPaySource('支払い方法 PayPay残高')).toBe('balance')
    expect(payPaySource('PayPayカード ゴールド')).toBe('card')
    expect(payPaySource('PayPay残高とPayPayカード')).toBeNull()
  })
})

describe('PayPay の画面の記録', () => {
  let db: KakeiboDB
  let repo: ReturnType<typeof createRepository>
  let bank: string
  let id: string
  const at = (h: number) => new Date(2027, 1, 10, h).getTime()
  let now: number
  beforeEach(async () => {
    now = at(18)
    db = new KakeiboDB(`paypay-${Math.random()}`)
    repo = createRepository(db, () => now++)
    bank = await repo.saveAccount({ kind: 'bank', name: 'テスト銀行' })
    id = await repo.saveAccount({ kind: 'emoney', name: 'PayPay 残高', linkedAccountId: bank })
  })
  afterEach(() => db.delete())
  const txs = async () => (await db.transactions.toArray()).filter((t) => t.deletedAt === null)
  const balance = async () => accountBalance(id, await db.balanceSnapshots.toArray(), await txs(), await db.transfers.toArray())?.amount
  const shot = (over: Partial<PayPayRecord> = {}): PayPayRecord => ({ kind: 'payment', no: NO, at: at(12), date: '2027-02-10', amount: 1230, merchant: '架空ストア', ...over })

  it('1 回だけ登録し、店の費目を覚える', async () => {
    expect(await repo.findPayPay(shot())).toEqual({ known: false, same: [] })
    await repo.recordPayPay(shot(), id, 'cat-daily', null)
    expect(await txs()).toMatchObject([{ amount: 1230, accountId: id, categoryId: 'cat-daily', memo: '架空ストア', unconfirmed: false }])
    expect((await repo.findPayPay(shot())).known).toBe(true)
    expect(await repo.categoryFor('架空ストア')).toBe('cat-daily')
  })

  it('支払い後の残高を先に入れても後に入れても、残高は変わらない', async () => {
    await repo.saveBalance(id, '2027-02-10', 5000)
    await repo.recordPayPay(shot(), id, 'cat-daily', null)
    expect(await balance()).toBe(5000)
    await repo.recordPayPay(shot({ no: NO.replace('0', '9'), at: now, amount: 300 }), id, 'cat-daily', null)
    expect(await balance()).toBe(4700)
  })

  it('手で入れた支払いにまとめ、別の取引番号の同額とはまとめない', async () => {
    const manual = await repo.addTransaction({ type: 'expense', amount: 1230, date: '2027-02-10', categoryId: 'cat-food', memo: '', accountId: null })
    expect((await repo.findPayPay(shot())).same.map((t) => t.id)).toEqual([manual])
    await repo.recordPayPay(shot(), id, 'cat-food', manual)
    expect(await txs()).toMatchObject([{ id: manual, accountId: id, memo: '架空ストア' }])
    expect(await repo.findPayPay(shot())).toMatchObject({ known: true })
    expect(await repo.findPayPay(shot({ no: NO.replace('0', '9') }))).toEqual({ known: false, same: [] })
  })

  it('チャージは支出に数えず、チャージ元から移す', async () => {
    const charge = shot({ kind: 'charge', amount: 3000, merchant: '' })
    await repo.recordPayPay(charge, id, '', null)
    expect(await txs()).toEqual([])
    expect(await db.transfers.toArray()).toMatchObject([{ amount: 3000, fromAccountId: bank, toAccountId: id }])
    expect((await repo.findPayPay(charge)).known).toBe(true)
  })

  it('残高払いの通知は残高に付け、何から払ったか分からない通知は確認を求める', async () => {
    const notice = (no: string, method: string) => ({ id: no, packageName: 'jp.ne.paypay.android.app', title: '取引が完了しました', text: `金額:500円\n店舗名:${no}屋\n支払い方法:${method}\n取引番号:${no}`, postedAt: at(12) })
    await repo.ingestNotices([notice('A', 'PayPay残高'), notice('B', '不明')])
    expect((await txs()).map((t) => [t.memo, t.accountId]).sort()).toEqual([['A屋', id], ['B屋', undefined]])
  })
})
