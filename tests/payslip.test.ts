import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository, type PayslipInput, type Repository } from '../src/db/repository'
import { parseBackup } from '../src/domain/backup'
import { compareItems, guessSection, guessUnit, incomeCandidates, mismatches, overtime, payslipTrend, payslipYears, previousPayslip, readWork, workText } from '../src/domain/payslip'
import type { Payslip } from '../src/domain/types'
import { registerMember } from '../src/sync/engine'

/** 架空の明細 */
const slip = (more: Partial<Payslip> = {}): Payslip => ({
  id: 'p', payDate: '2027-01-25', month: '2026-12', kind: 'salary',
  items: [
    { section: 'pay', name: '基本給', value: 250_000 }, { section: 'pay', name: '時間外手当', value: 30_000 },
    { section: 'tax', name: '健康保険料', value: 12_000 }, { section: 'tax', name: '厚生年金保険料', value: 25_000 },
    { section: 'tax', name: '所得税', value: 6000 }, { section: 'tax', name: '住民税', value: 10_000 }, { section: 'saving', name: '持株会', value: 7000 },
    { section: 'work', name: '残業時間', value: 750, unit: 'time' }, { section: 'work', name: '出勤日数', value: 19.5, unit: 'day' },
  ],
  gross: 280_000, deductions: 60_000, net: 220_000, transactionId: null, updatedAt: 1, deletedAt: null, ...more,
})
const input = (more: Partial<Payslip> = {}): PayslipInput => {
  const { transactionId: _, updatedAt: __, deletedAt: ___, id: ____, ...rest } = slip(more)
  return { ...rest, ...(more.id && { id: more.id }) }
}

describe('給与明細の計算', () => {
  it('合計が合わなければ、どれがいくら違うかを返す', () => {
    expect(mismatches(slip())).toEqual([])
    expect(mismatches(slip({ gross: 281_000 }))).toEqual([
      { label: '総支給額', calculated: 280_000, written: 281_000 }, { label: '差引支給額', calculated: 221_000, written: 220_000 },
    ])
  })
  it('名前から区分を決め、前に直した区分を優先する', () => {
    expect(['基本給', '時間外手当', '健康保険', '所得税', '財形貯蓄', '親睦会費', '残業時間', '欠勤控除', '通勤手当'].map((n) => guessSection(n)))
      .toEqual(['pay', 'pay', 'tax', 'tax', 'saving', 'other', 'work', 'other', 'pay'])
    expect(guessSection('親睦会費', [slip({ items: [{ section: 'saving', name: '親睦会費', value: 1 }] })])).toBe('saving')
    expect([guessUnit('残業時間'), guessUnit('深夜'), guessUnit('有給日数')]).toEqual(['time', 'time', 'day'])
  })
  it('勤怠の書き方を読む', () => {
    expect(['12:30', '１２．５', '12時間30分', '0:05', '12:75', 'x', ''].map((t) => readWork(t, 'time'))).toEqual([750, 750, 750, 5, null, null, null])
    expect(['19.5', '20日', '-1'].map((t) => readWork(t, 'day'))).toEqual([19.5, 20, null])
    expect(workText(65, 'time')).toBe('1:05')
  })
  it('前の明細と比べる。なくなった項目も出す', () => {
    const r = compareItems([{ section: 'pay', name: '基本給', value: 3 }, { section: 'pay', name: '新手当', value: 1 }], [{ section: 'pay', name: '基本給', value: 2 }, { section: 'pay', name: '旧手当', value: 5 }])
    expect(r.map((i) => [i.name, i.value, i.before])).toEqual([['基本給', 3, 2], ['新手当', 1, null], ['旧手当', 0, 5]])
  })
  it('推移と年の合計は支払日で分ける', () => {
    const list = [slip({ id: 'a', payDate: '2026-12-25' }), slip({ id: 'b' }), slip({ id: 'c', payDate: '2026-12-10', kind: 'bonus', items: [], gross: 100, net: 90 })]
    expect(payslipTrend(list, 12)).toEqual([{ month: '2026-12', gross: 280_000, net: 220_000, overtime: 750 }, { month: '2027-01', gross: 280_000, net: 220_000, overtime: 750 }])
    expect(payslipYears(list)[1]).toEqual({ year: '2026', count: 2, gross: 280_100, net: 220_090, social: 37_000, incomeTax: 6000, residentTax: 10_000 })
    expect(previousPayslip(list, 'salary', '2027-01-25')?.id).toBe('a')
    expect(overtime([{ section: 'work', name: '残業合計', value: 9, unit: 'time' }, { section: 'work', name: '深夜残業', value: 4, unit: 'time' }])).toBe(9)
  })
})

describe('給与明細の保存と収入', () => {
  let db: KakeiboDB
  let repo: Repository
  let now = 1000
  beforeEach(() => {
    db = new KakeiboDB(`payslip-${Math.random()}`)
    repo = createRepository(db, () => ++now)
  })
  afterEach(() => db.delete())
  const incomes = async () => (await db.transactions.toArray()).filter((t) => t.deletedAt === null && t.type === 'income')
  const candidates = async (p = input()) =>
    incomeCandidates(p, (await db.transactions.toArray()).filter((t) => t.deletedAt === null), await db.recurringRules.toArray(), await db.payslips.toArray())
  const rule = (amount: number) => repo.saveRecurringRule({ dayOfMonth: 25, type: 'income', amount, categoryId: 'cat-salary', memo: '給料', active: true })

  it('差引支給額だけを収入に数え、取り消すと元に戻る', async () => {
    const undo = await repo.undoable(() => repo.savePayslip(input(), { link: null, accountId: null }))
    expect(await incomes()).toMatchObject([{ amount: 220_000, memo: '給与', categoryId: 'cat-salary', date: '2027-01-25' }])
    expect(JSON.stringify(await incomes())).not.toMatch(/基本給|payslip|明細/)
    await repo.undo(undo)
    expect(await incomes()).toEqual([])
    expect((await db.payslips.toArray())[0]!.deletedAt).not.toBeNull()
  })

  it('登録済みの定期取引と結び付け、手取りに直す。CSV を取り込んでも 1 件のまま', async () => {
    await rule(200_000)
    await repo.applyRecurring('2027-01-25')
    const [c] = await candidates()
    expect(c).toMatchObject({ amount: 200_000, upcoming: false })
    await repo.savePayslip(input(), { link: c!.id, accountId: null })
    expect(await incomes()).toMatchObject([{ id: c!.id, amount: 220_000 }])
    expect(await candidates(input({ kind: 'salary' }))).toEqual([])

    const bank = await repo.saveAccount({ kind: 'bank', name: '架空銀行' })
    const row = { date: '2027-01-25', description: 'キュウヨ', amount: 220_000, direction: 'in' as const, balance: null }
    const columns = { date: 0, description: 1, out: 2, in: 3, signed: null, balance: null }
    await repo.importStatement(bank, { rows: [row], unreadable: 0 } as never, { headerKey: 'k', columns }, '2027-01-26')
    expect(await incomes()).toHaveLength(1)
    expect(await incomes()).toMatchObject([{ accountId: bank }])
  })

  it('支給日より前に入れても、あとから定期取引が重ならない', async () => {
    await rule(200_000)
    const [c] = await candidates()
    expect(c).toMatchObject({ upcoming: true })
    await repo.savePayslip(input(), { link: c!.id, accountId: null })
    await repo.applyRecurring('2027-01-25')
    expect(await incomes()).toMatchObject([{ amount: 220_000, memo: '給料' }])
  })

  it('CSV で登録済みの同じ額の収入と結び付ける', async () => {
    const id = await repo.addTransaction({ date: '2027-01-24', type: 'income', amount: 220_000, categoryId: 'cat-salary', memo: 'キュウヨ' })
    await repo.addTransaction({ date: '2027-01-20', type: 'income', amount: 220_000, categoryId: 'cat-salary', memo: '離れた日' })
    expect((await candidates()).map((c) => c.id)).toEqual([id])
  })

  it('直すと結び付いた収入も直る。履歴で額を変えてあれば触らない', async () => {
    const id = await repo.savePayslip(input(), { link: null, accountId: null })
    await repo.savePayslip(input({ id, net: 221_000, payDate: '2027-01-22' }), { link: null, accountId: null })
    const [t] = await incomes()
    expect(t).toMatchObject({ amount: 221_000, date: '2027-01-22' })
    await repo.updateTransaction(t!.id, { ...t!, amount: 1 })
    await repo.savePayslip(input({ id, net: 222_000 }), { link: null, accountId: null })
    expect((await incomes())[0]!.amount).toBe(1)
  })

  it('削除では、収入を残すか選べる', async () => {
    const keep = await repo.savePayslip(input(), { link: null, accountId: null })
    await repo.deletePayslip(keep, false)
    expect(await incomes()).toHaveLength(1)
    const drop = await repo.savePayslip(input({ payDate: '2027-02-25' }), { link: null, accountId: null })
    await repo.deletePayslip(drop, true)
    expect(await incomes()).toHaveLength(1)
  })

  it('バックアップは自分の分だけを含み、ほかの人の端末には取り込まない', async () => {
    await registerMember(db, 'A')
    await repo.savePayslip(input(), { link: null, accountId: null })
    await db.payslips.add(slip({ id: 'x', member: 'B' }))
    const { backup, rejected } = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect([rejected, backup.payslips.map((p) => p.member)]).toEqual([0, ['A']])
    for (const [member, count] of [['B', 0], ['A', 1]] as const) {
      const other = new KakeiboDB(`payslip-other-${Math.random()}`)
      await registerMember(other, member)
      await createRepository(other).importBackup(backup)
      expect(await other.payslips.count()).toBe(count)
      await other.delete()
    }
  })
})
