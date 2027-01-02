import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository } from '../src/db/repository'
import { isAccount, parseBackup } from '../src/domain/backup'
import { budgetFor, budgetState, dailyExpenses } from '../src/domain/budget'
import { cardSpend, closingPeriod, DEFAULT_CARD, feePeriod, paymentDate, summarizeCard } from '../src/domain/cards'
import type { RawNotice } from '../src/domain/notice'
import type { CardSettings, RecurringRule, Transaction } from '../src/domain/types'

const tx = (date: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id: `${date}-${amount}`, date, type: 'expense', amount, categoryId: 'cat-food', memo: '', createdAt: 0, updatedAt: 0, deletedAt: null, accountId: 'c', ...over,
})
const card = (over: Partial<CardSettings>): CardSettings => ({ ...DEFAULT_CARD, ...over })

describe('予算', () => {
  it('次に変更するまで以降の月に適用し、0 は予算なしとする', () => {
    const b = (fromMonth: string, amount: number) => ({ id: fromMonth, fromMonth, amount, updatedAt: 0 })
    const list = [b('2027-01', 200_000), b('2027-03', 0), b('2026-11', 150_000)]
    expect(['2026-10', '2026-12', '2027-02', '2027-04'].map((m) => budgetFor(m, list))).toEqual([null, 150_000, 200_000, null])
  })
  describe('予算の状態', () => {
    const tx = (amount: number, id = 't') => ({ id, type: 'expense', amount, date: '2027-01-02', deletedAt: null }) as Transaction
    const rent = { id: 'r', active: true, deletedAt: null, type: 'expense', amount: 80_000, lastGenerated: null } as RecurringRule
    const state = (txs: Transaction[], rules: RecurringRule[] = [], today = '2027-01-02') => budgetState(200_000, today, txs, rules)
    it('1 日に使える額が、月の初めの 8 割を下回ると注意にする', () => {
      expect(state([])).toBe('good')
      expect(state([tx(45_000)])).toBe('good')
      expect(state([tx(46_000)])).toBe('warn')
      expect(state([tx(46_000)], [], '2027-01-20')).toBe('good')
    })
    it('予算を 1 円でも超えたら超過にする', () => {
      expect(state([tx(200_000)])).toBe('warn')
      expect(state([tx(200_001)])).toBe('bad')
    })
    it('定期の支払いは、登録の前後で判定を変えない', () => {
      const made = { ...rent, lastGenerated: '2027-01' }
      const paid = tx(80_000, 'rec-r-2027-01')
      expect(state([], [rent])).toBe('good')
      expect(state([paid], [made])).toBe('good')
      expect(state([tx(30_000)], [rent])).toBe('warn')
      expect(state([tx(30_000), paid], [made])).toBe('warn')
    })
    it('ほかの月、収入、削除した記録は数えない', () => {
      expect(state([{ ...tx(999_999), date: '2026-12-31' }, { ...tx(999_999), type: 'income' }, { ...tx(999_999), deletedAt: 1 }])).toBe('good')
    })
  })
  it('7 日間の支出は、収入と削除済みを除き、記録のない日を 0 にする', () => {
    const days = dailyExpenses('2027-01-03', 7, [tx('2026-12-28', 100), tx('2026-12-27', 9), tx('2027-01-03', 5), tx('2027-01-03', 7, { type: 'income' }), tx('2027-01-02', 8, { deletedAt: 1 })])
    expect(days.map((d) => d.amount)).toEqual([100, 0, 0, 0, 0, 0, 5])
  })
})

describe('締め期間と支払日', () => {
  it('締め日の翌日から次の締め日までとし、月末と年をまたぐ', () => {
    expect(closingPeriod(15, '2027-01-15')).toEqual({ from: '2026-12-16', to: '2027-01-15' })
    expect(closingPeriod(15, '2026-12-16')).toEqual({ from: '2026-12-16', to: '2027-01-15' })
    expect(closingPeriod(31, '2027-02-10')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(closingPeriod(30, '2027-03-01')).toEqual({ from: '2027-03-01', to: '2027-03-30' })
    expect(closingPeriod(null, '2027-04-30')).toEqual({ from: '2027-04-01', to: '2027-04-30' })
  })
  it('支払日は締め日の月から数え、その日がない月は末日にする', () => {
    expect(paymentDate(card({ closingDay: 31, paymentDay: 31, paymentMonthOffset: 1 }), { from: '2027-01-01', to: '2027-01-31' })).toBe('2027-02-28')
    expect(paymentDate(card({ closingDay: 15 }), { from: '2026-12-16', to: '2027-01-15' })).toBeNull()
  })
  it('次の支払いは、締め済みで支払い前の期間を優先する', () => {
    const c = card({ closingDay: 31, paymentDay: 10 })
    const txs = [tx('2026-12-20', 3000), tx('2027-01-03', 500)]
    expect(summarizeCard('c', c, txs, [], '2027-01-05')).toMatchObject({ spend: 500, paysOn: '2027-02-10', nextPayment: { date: '2027-01-10', amount: 3000 } })
    expect(summarizeCard('c', c, txs, [], '2027-01-11').nextPayment).toEqual({ date: '2027-02-10', amount: 500 })
  })
})

describe('目標と年会費', () => {
  it('年会費の対象期間は開始月から 1 年間', () => {
    expect(feePeriod(6, '2027-05-31')).toEqual({ from: '2026-06-01', to: '2027-05-31' })
    expect(feePeriod(6, '2027-06-01')).toEqual({ from: '2027-06-01', to: '2028-05-31' })
  })
  it('返金を引いた決済額からポイントを見込み、特典と合わせて残りを求める', () => {
    const txs = [tx('2026-07-01', 650_000), tx('2026-07-02', 10_000, { type: 'income' }), tx('2026-05-31', 999), tx('2026-07-03', 5, { accountId: 'x' })]
    const benefit = { id: 'b', accountId: 'c', date: '2026-08-01', name: '優待', value: 2000, updatedAt: 0, deletedAt: null }
    const s = summarizeCard('c', card({ annualFee: 5500, feeMonth: 6, pointRateBp: 50, target: { amount: 1_000_000, from: '2026-06-01', to: '2027-05-31' } }), txs,
      [benefit, { ...benefit, date: '2026-05-01' }, { ...benefit, deletedAt: 1 }, { ...benefit, accountId: 'x' }], '2027-01-05')
    expect(s).toMatchObject({ points: 3200, benefits: 2000, feeRemaining: 300, target: { spent: 640_000, remaining: 360_000, ratio: 0.64 } })
  })
})

describe('カードの保存と対応付け', () => {
  let db: KakeiboDB
  let now = 1000
  const open = () => createRepository(db, () => ++now)
  beforeEach(async () => { db = new KakeiboDB(`cards-${Math.random()}`); await db.open() })
  afterEach(async () => { await db.delete() })

  const at = new Date(2027, 0, 20, 12).getTime()
  const vpass = (id: string, amount: number, postedAt = at): RawNotice => ({
    id, packageName: 'com.smbc_card.vpass', title: 'ご利用のお知らせ', text: `ご利用日時：2027/01/20 12:00\nテストストア（買物）\n${amount.toLocaleString()}円`, postedAt,
  })
  const spend = async (id: string) => cardSpend(id, { from: '2000-01-01', to: '2099-12-31' }, await db.transactions.toArray())
  const period = { dayOfMonth: 20, type: 'expense' as const, amount: 1490, categoryId: 'cat-fun', memo: '動画', active: true }

  it('通知をカードに対応付けると、記録済みの支払いと以後の支払いに適用する', async () => {
    const repo = open()
    const id = await repo.saveAccount({ kind: 'card', name: 'A' })
    await repo.ingestNotices([vpass('1', 1000)])
    expect(await spend(id)).toBe(0)
    await repo.saveCard(id, card({ noticeSource: 'smbc-vpass-notice' }))
    expect(await spend(id)).toBe(1000)
    await repo.ingestNotices([vpass('2', 300)])
    expect(await spend(id)).toBe(1300)
    await repo.saveAccount({ id, kind: 'card', name: '改名' })
    expect((await db.accounts.get(id))?.card?.noticeSource).toBe('smbc-vpass-notice')
  })

  it('同じ通知を 2 枚のカードに割り当てない', async () => {
    const repo = open()
    const [a, b] = [await repo.saveAccount({ kind: 'card', name: 'A' }), await repo.saveAccount({ kind: 'card', name: 'B' })]
    await repo.saveCard(a, card({ noticeSource: 'smbc-vpass-notice' }))
    await repo.saveCard(b, card({ noticeSource: 'smbc-vpass-notice' }))
    expect((await db.accounts.get(a))?.card?.noticeSource).toBeNull()
  })

  it('カードの定期取引と利用通知は、どちらが先でも 1 件にする', async () => {
    for (const noticeFirst of [true, false]) {
      await db.delete()
      await db.open()
      const repo = open()
      const id = await repo.saveAccount({ kind: 'card', name: 'A' })
      await repo.saveCard(id, card({ noticeSource: 'smbc-vpass-notice' }))
      await repo.saveRecurringRule({ ...period, accountId: id })
      const steps = [() => repo.ingestNotices([vpass('1', 1490)]), () => repo.applyRecurring('2027-01-20')]
      for (const run of noticeFirst ? steps : steps.reverse()) await run()
      expect(await spend(id)).toBe(1490)
      await repo.ingestNotices([vpass('2', 1490, at + 1)])
      expect(await spend(id)).toBe(2980)
    }
  })

  it('PayPay とまとめたカード払いを元に戻すと、PayPay 側からカードを外す', async () => {
    const repo = open()
    const id = await repo.saveAccount({ kind: 'card', name: 'A' })
    await repo.saveCard(id, card({ noticeSource: 'smbc-vpass-notice' }))
    await repo.ingestNotices([
      { id: 'p', packageName: 'jp.ne.paypay.android.app', title: '取引が完了しました', text: '金額:700円\n店舗名:テストストア\n取引番号:T1', postedAt: at },
      vpass('v', 700, at + 1),
    ])
    expect(await spend(id)).toBe(700)
    await repo.unmergeInboxItem((await db.inboxItems.where('status').equals('merged').first())!.id)
    expect(await spend(id)).toBe(700)
    expect(await db.transactions.count()).toBe(2)
  })

  it('編集で口座を省略すると維持し、null で外す', async () => {
    const repo = open()
    const input = { date: '2027-01-01', type: 'expense' as const, amount: 1, categoryId: 'cat-food', memo: '' }
    const id = await repo.addTransaction({ ...input, accountId: 'c' })
    await repo.updateTransaction(id, { ...input, amount: 2 })
    expect((await db.transactions.get(id))?.accountId).toBe('c')
    await repo.updateTransaction(id, { ...input, accountId: null })
    expect((await db.transactions.get(id))?.accountId).toBeUndefined()
  })

  it('予算・特典・目標・カードの設定をバックアップから復元する', async () => {
    const repo = open()
    const id = await repo.saveAccount({ kind: 'card', name: 'A' })
    await repo.saveCard(id, card({ closingDay: 15, target: { amount: 1, from: '2027-01-01', to: '2027-12-31' } }))
    await repo.saveBudget('2027-01', 200_000)
    await repo.addCardBenefit({ accountId: id, date: '2027-01-01', name: '優待', value: 500 })
    await repo.saveGoal({ name: '旅行', targetAmount: 1000, currentAmount: 0 })
    const { backup, rejected } = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(rejected).toBe(0)
    const other = new KakeiboDB(`cards-other-${Math.random()}`)
    await createRepository(other).importBackup(backup)
    expect([await other.budgets.count(), await other.cardBenefits.count(), await other.savingGoals.count()]).toEqual([1, 1, 1])
    expect((await other.accounts.get(id))?.card?.closingDay).toBe(15)
    await other.delete()
  })

  it('不正なカードの設定を受け付けない', async () => {
    const repo = open()
    const a = (await db.accounts.get(await repo.saveAccount({ kind: 'card', name: 'A' })))!
    expect(isAccount({ ...a, card: card({}) })).toBe(true)
    expect(isAccount({ ...a, card: card({ closingDay: 32 }) })).toBe(false)
    expect(isAccount({ ...a, card: card({ target: { amount: 1, from: '2027-02-01', to: '2027-01-01' } }) })).toBe(false)
  })
})
