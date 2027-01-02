import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { isSyncChange } from '../server/kinds'
import { KakeiboDB } from '../src/db/db'
import { createRepository } from '../src/db/repository'
import { accountBalance, assetTrend, freeSavings, methodSpend, monthsToGoal, orderMethods, percentages, settle, totalAssets } from '../src/domain/accounts'
import { parseBackup } from '../src/domain/backup'
import { DEFAULT_CARD, summarizeCard } from '../src/domain/cards'
import { balanceNow, formatSpan, payoff, planLoan, readRate } from '../src/domain/loans'
import { readYen } from '../src/domain/money'
import type { Account, BalanceSnapshot, Loan, SavingGoal } from '../src/domain/types'

const loan = (o: Partial<Loan> = {}): Loan => ({
  id: 'l', name: 'ローン', balance: 24_500_000, balanceOn: '2027-01-02', rateMilli: 900, monthlyPayment: 76_000, bonus: null,
  extraMonthly: 0, lumpSum: 0, updatedAt: 1, deletedAt: null, ...o,
})
const acc = (id: string, kind: Account['kind'], o: Partial<Account> = {}): Account => ({ id, kind, name: id, format: null, lastImportedOn: null, updatedAt: 1, deletedAt: null, ...o })
const snap = (accountId: string, date: string, amount: number): BalanceSnapshot => ({ id: `${accountId}${date}`, accountId, date, amount, source: 'manual', updatedAt: 1 })

describe('ローンの返済計画', () => {
  it('毎月の利息を切り捨て、期間を短くする方式で計算する', () => {
    const p = planLoan(loan({ extraMonthly: 10_000 }), '2027-01-02')!
    expect([p.base.months, p.base.interest, p.base.finishesIn]).toEqual([370, 3_557_019, '2057-11'])
    expect([p.plan.months, p.plan.interest, p.monthsSaved]).toEqual([321, 3_072_545, 49])
  })

  it('ボーナス返済を支払月にだけ上乗せする', () => {
    // 利息なしなら手で数えられる: 2〜5 月 4 万、6 月 1 万 + 5 万で残り 0
    const r = payoff(100_000, '2027-01', { rateMilli: 0, monthlyPayment: 10_000, bonus: { amount: 50_000, months: [6, 12] } })!
    expect(r.points).toEqual([100_000, 90_000, 80_000, 70_000, 60_000, 0])
    expect(r.finishesIn).toBe('2027-06')
  })

  it('毎月の返済だけでは終わらなくても、ボーナス返済で終わるなら計算する', () => {
    const t = { rateMilli: 12_000, monthlyPayment: 9_000 }
    expect(payoff(1_000_000, '2027-01', { ...t, bonus: null })).toBeNull()
    expect(payoff(1_000_000, '2027-01', { ...t, bonus: { amount: 100_000, months: [7, 12] } })).not.toBeNull()
  })

  it('登録した月より後の返済を、残りから差し引く', () => {
    const l = loan({ balance: 100_000, rateMilli: 0, monthlyPayment: 10_000, bonus: { amount: 20_000, months: [2] } })
    expect([balanceNow(l, '2027-01-31'), balanceNow(l, '2027-03-01'), balanceNow(l, '2030-01-01')]).toEqual([100_000, 60_000, 0])
  })

  it('まとめて返す額が残りを超えても、残りの分だけを返す', () => {
    const p = planLoan(loan({ balance: 50_000, lumpSum: 90_000 }), '2027-01-02')!
    expect([p.plan.months, p.plan.interest, p.plan.finishesIn]).toEqual([0, 0, '2027-01'])
  })

  it('期間と金利の表記', () => {
    expect([formatSpan(0), formatSpan(12), formatSpan(49)]).toEqual(['0 か月', '1 年', '4 年 1 か月'])
    expect([readRate('０．９％'), readRate('2.975'), readRate('20'), readRate('20.1'), readRate('-1'), readRate('')]).toEqual([900, 2975, 20_000, null, null, null])
  })
})

it('入力欄の金額は、全角、円記号、桁区切りを受け付ける', () => {
  expect(['１５０，０００', '¥1,234', '￥500円', '0', '9999999999'].map((t) => readYen(t))).toEqual([150_000, 1234, 500, 0, 9_999_999_999])
  expect(['', '1,2', '-5', '1.5', 'abc', '10000000000'].map((t) => readYen(t))).toEqual([null, null, null, null, null, null])
  expect([readYen('-5,000', true), readYen('−0', true)]).toEqual([-5000, 0])
})

describe('資産と目標', () => {
  const accounts = [acc('b', 'bank'), acc('n', 'securities'), acc('c', 'card'), acc('d', 'debit', { linkedAccountId: 'b' })]

  it('月末ごとの合計を出し、記録のない月は空にする', () => {
    const snaps = [snap('b', '2026-11-10', 100), snap('b', '2026-12-20', 300), snap('n', '2027-01-02', 1000)]
    const t = assetTrend('2027-01-02', 4, accounts, snaps, [], [])
    expect(t.points.map((p) => p.total)).toEqual([null, 100, 300, 1300])
    // 1 月に登録した証券は、増えた額に数えない
    expect(t.change).toBe(0)
  })

  it('カードとデビットを資産に数えない。取り消した残高は使わない', () => {
    const s = [snap('b', '2027-01-01', 500), { ...snap('b', '2027-01-02', 900), deletedAt: 5 }]
    const b = accountBalance('b', s, [], [])!
    expect(b.amount).toBe(500)
    expect(totalAssets(accounts, new Map([['b', b], ['c', { amount: 99, asOf: '' }], ['d', { amount: 99, asOf: '' }]]))).toBe(500)
  })

  it('割り当てていない貯金には、銀行口座だけを数える', () => {
    const g: SavingGoal = { id: 'g', name: '車', targetAmount: 1000, currentAmount: 300, monthlyAmount: 200, updatedAt: 1, deletedAt: null }
    expect(freeSavings(accounts, new Map([['b', { amount: 500, asOf: '' }], ['n', { amount: 9000, asOf: '' }]]), [g])).toBe(200)
    expect([monthsToGoal(g), monthsToGoal({ ...g, monthlyAmount: undefined }), monthsToGoal({ ...g, currentAmount: 1000 })]).toEqual([4, null, 0])
  })

  it('割合の合計を 100 にそろえる', () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33])
    expect([percentages([0, 0]), percentages([-5, 10])]).toEqual([[0, 0], [0, 100]])
  })
})

describe('支払い方法の結び付け', () => {
  const list = [
    acc('bank', 'bank'), acc('credit', 'card', { linkedAccountId: 'bank' }), acc('debit', 'debit', { linkedAccountId: 'bank' }),
    acc('iD', 'touch', { linkedAccountId: 'debit' }), acc('ic', 'emoney', { linkedAccountId: 'credit', countOnCharge: true }), acc('pay', 'emoney', { linkedAccountId: 'credit' }),
  ]
  it('デビットとタッチ決済は元の口座やカードの支払いにする', () => {
    expect(['credit', 'debit', 'iD', 'ic', 'pay'].map((id) => settle(id, list))).toEqual([
      { accountId: 'credit' },
      { accountId: 'bank', viaAccountId: 'debit' },
      { accountId: 'bank', viaAccountId: 'iD' },
      { accountId: 'credit', viaAccountId: 'ic' },
      { accountId: 'pay' },
    ])
  })
  it('結び付けが輪になっていても止まる', () => {
    const loop = [acc('a', 'touch', { linkedAccountId: 'b' }), acc('b', 'touch', { linkedAccountId: 'a' })]
    expect(settle('a', loop).accountId).toBe('b')
  })
})

describe('保存と取り消し', () => {
  let db: KakeiboDB
  let repo: ReturnType<typeof createRepository>
  let n = 0
  beforeEach(() => {
    db = new KakeiboDB(`money-${++n}`)
    repo = createRepository(db)
  })
  const tx = (o = {}) => ({ date: '2027-01-02', type: 'expense' as const, amount: 800, categoryId: 'cat-food', memo: '', ...o })

  it('デビットの支払いで口座の残高が減り、結び付けを後から決めても同じになる', async () => {
    const bank = await repo.saveAccount({ kind: 'bank', name: '銀行' })
    await repo.saveBalance(bank, '2027-01-01', 10_000)
    const debit = await repo.saveAccount({ kind: 'debit', name: 'デビット' })
    await repo.addTransaction(tx({ accountId: debit }))
    await repo.saveAccount({ id: debit, kind: 'debit', name: 'デビット', linkedAccountId: bank })
    await repo.addTransaction(tx({ accountId: debit, amount: 200 }))
    const txs = await db.transactions.toArray()
    expect(accountBalance(bank, await db.balanceSnapshots.toArray(), txs, [])!.amount).toBe(9000)
    expect(methodSpend(debit, '2027-01-01', '2027-01-31', await db.accounts.toArray(), txs)).toBe(1000)
  })

  it('金額だけを直しても、支払い方法の結び付けは変わらない', async () => {
    const bank = await repo.saveAccount({ kind: 'bank', name: '銀行' })
    const debit = await repo.saveAccount({ kind: 'debit', name: 'デビット', linkedAccountId: bank })
    const id = await repo.addTransaction(tx({ accountId: debit }))
    await repo.updateTransaction(id, tx({ amount: 900, accountId: debit }))
    expect(await db.transactions.get(id)).toMatchObject({ amount: 900, accountId: bank, viaAccountId: debit })
    await repo.updateTransaction(id, tx({ amount: 900, accountId: bank }))
    expect((await db.transactions.get(id))!.viaAccountId).toBeUndefined()
    await repo.updateTransaction(id, tx({ amount: 900, accountId: null }))
    expect((await db.transactions.get(id))!.accountId).toBeUndefined()
  })

  it('カードからのチャージは支出に数えず、引き落としの額には入れる', async () => {
    const card = await repo.saveAccount({ kind: 'card', name: 'カード' })
    const pay = await repo.saveAccount({ kind: 'emoney', name: '残高', linkedAccountId: card })
    await repo.addCharge(pay, '2027-01-02', 4000)
    const s = summarizeCard(card, { ...DEFAULT_CARD, closingDay: 31, paymentDay: 10 }, [], [], '2027-01-02', await db.transfers.toArray())
    expect(s.spend).toBe(4000)
    expect(await db.transactions.count()).toBe(0)
  })

  it('口座への入金は収支に数えず、あとで取り込んだ明細と二重にならない', async () => {
    const own = await repo.saveAccount({ kind: 'bank', name: 'じぶん銀行' })
    const joint = await repo.saveAccount({ kind: 'bank', name: '共同' })
    await repo.saveBalance(own, '2027-01-02', 50_000)
    await repo.saveBalance(joint, '2027-01-02', 0)
    // 残高を入力した日の入金も、入力より後に記録したものなら反映する
    await repo.addDeposit(own, joint, '2027-01-02', 30_000)
    await repo.addDeposit(null, joint, '2027-01-02', 20_000)
    const balance = async (id: string) => accountBalance(id, await db.balanceSnapshots.toArray(), await db.transactions.toArray(), await db.transfers.toArray())!.amount
    expect([await balance(own), await balance(joint)]).toEqual([20_000, 50_000])
    const columns = { date: 0, description: 1, out: null, in: 2, signed: null, balance: null }
    const result = await repo.importStatement(
      joint, { rows: [{ date: '2027-01-02', description: 'じぶん銀行', direction: 'in', amount: 30_000, balance: null }], unreadable: 0 } as never, { header: [], columns } as never, '2027-01-03')
    expect(result.transfers).toBe(1)
    expect(await db.transfers.count()).toBe(2)
    expect(await db.transactions.count()).toBe(0)
  })

  it('口座を直しても、カードの設定と CSV の形式を残す', async () => {
    const id = await repo.saveAccount({ kind: 'card', name: 'カード' })
    await repo.saveCard(id, { ...DEFAULT_CARD, paymentDay: 10 })
    await repo.saveAccount({ id, kind: 'card', name: '新しい名前', endedOn: '2027-01-02' })
    await repo.saveAccount({ id, kind: 'card', name: '新しい名前', endedOn: undefined })
    expect(await db.accounts.get(id)).toMatchObject({ name: '新しい名前', card: { paymentDay: 10 }, endedOn: undefined })
  })

  it('取り消すと、その操作が変えたものだけを戻す', async () => {
    const id = await repo.addTransaction(tx())
    const goal = { name: '車', targetAmount: 1000, currentAmount: 0 }
    const undo = await repo.undoable(() => repo.updateTransaction(id, tx({ amount: 1 })))
    const undoAdd = await repo.undoable(() => repo.addTransaction(tx({ amount: 5 })))
    await repo.saveGoal(goal)
    await repo.undo(undo)
    expect((await db.transactions.get(id))!.amount).toBe(800)
    expect((await db.transactions.toArray()).filter((t) => t.deletedAt === null)).toHaveLength(2)
    await repo.undo(undoAdd)
    expect((await db.transactions.toArray()).filter((t) => t.deletedAt === null)).toHaveLength(1)
    expect((await db.savingGoals.toArray())[0].deletedAt).toBeNull()
    // 2 回押しても、後から直した内容を上書きしない
    await repo.updateTransaction(id, tx({ amount: 777 }))
    await repo.undo(undo)
    expect((await db.transactions.get(id))!.amount).toBe(777)
  })

  it('取り消した内容も同期の対象になる', async () => {
    const undo = await repo.undoable(() => repo.saveLoan(loan({ id: 'x' })))
    await db.outbox.clear()
    await repo.undo(undo)
    expect(await db.outbox.toArray()).toEqual([{ kind: 'loans', id: 'x' }])
    expect((await db.loans.get('x'))!.deletedAt).not.toBeNull()
  })

  it('新しい項目を、バックアップとサーバーの検証に通す', async () => {
    const bank = await repo.saveAccount({ kind: 'bank', name: '銀行', pinned: true })
    await repo.saveAccount({ kind: 'stock', name: '持ち株会', principal: 100 })
    await repo.saveAccount({ kind: 'emoney', name: 'IC', linkedAccountId: bank, countOnCharge: true, endedOn: '2027-01-01' })
    await repo.saveLoan(loan({ bonus: { amount: 100_000, months: [7, 12] } }))
    await repo.saveGoal({ name: '猫', targetAmount: 10, currentAmount: 0, monthlyAmount: 1, icon: 'cat' })
    const { backup, rejected } = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect([rejected, backup.accounts.length, backup.loans.length]).toEqual([0, 3, 1])
    expect(isSyncChange({ kind: 'loans', record: backup.loans[0] })).toBe(true)
    for (const bad of [{ bonus: { amount: 1, months: [13] } }, { bonus: { amount: 1, months: [] } }, { bonus: { amount: 1, months: [6, 6] } }, { rateMilli: 20_001 }, { monthlyPayment: 0 }])
      expect(isSyncChange({ kind: 'loans', record: loan(bad) })).toBe(false)
  })

  it('固定したもの、最近使ったものの順に並べる', async () => {
    const a = await repo.saveAccount({ kind: 'cash', name: 'A' })
    const b = await repo.saveAccount({ kind: 'cash', name: 'B' })
    const c = await repo.saveAccount({ kind: 'cash', name: 'C', pinned: true })
    await repo.addTransaction(tx({ accountId: b }))
    const list = orderMethods(await db.accounts.toArray(), await db.transactions.toArray())
    expect(list.map((x) => x.id)).toEqual([c, b, a])
  })
})
