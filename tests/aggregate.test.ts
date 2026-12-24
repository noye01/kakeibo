import { describe, expect, it } from 'vitest'
import { expenseChangeRatio, filterTransactions, monthlyTrend, summarizeMonth } from '../src/domain/aggregate'
import { defaultCategories } from '../src/domain/defaults'
import type { Transaction } from '../src/domain/types'

let seq = 0
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${++seq}`,
  date: '2026-12-01',
  type: 'expense',
  amount: 100,
  categoryId: 'cat-food',
  memo: '',
  createdAt: seq,
  updatedAt: seq,
  deletedAt: null,
  ...p,
})

const cats = defaultCategories()

describe('summarizeMonth', () => {
  const txs = [
    tx({ amount: 3000, categoryId: 'cat-food' }),
    tx({ amount: 1000, categoryId: 'cat-daily' }),
    tx({ amount: 1000, categoryId: 'cat-food', date: '2026-12-31' }),
    tx({ amount: 250000, type: 'income', categoryId: 'cat-salary', date: '2026-12-25' }),
    tx({ amount: 9999, date: '2026-11-30' }),
    tx({ amount: 5000, deletedAt: 1 }),
  ]

  it('月内・未削除のみ集計し収支差額を出す', () => {
    const s = summarizeMonth('2026-12', txs, cats)
    expect(s.income).toBe(250000)
    expect(s.expense).toBe(5000)
    expect(s.balance).toBe(245000)
  })

  it('カテゴリ別は金額降順で構成比を持つ', () => {
    const s = summarizeMonth('2026-12', txs, cats)
    expect(s.expenseByCategory).toEqual([
      { categoryId: 'cat-food', name: '食費', amount: 4000, ratio: 0.8 },
      { categoryId: 'cat-daily', name: '日用品', amount: 1000, ratio: 0.2 },
    ])
  })

  it('取引が無い月は 0', () => {
    const s = summarizeMonth('2025-01', txs, cats)
    expect(s).toMatchObject({ income: 0, expense: 0, balance: 0, expenseByCategory: [] })
  })
})

describe('monthlyTrend', () => {
  it('年をまたいで直近 n か月を古い順に返す', () => {
    const t = monthlyTrend('2027-01', 3, [
      tx({ date: '2026-11-05', amount: 10 }),
      tx({ date: '2027-01-05', amount: 20, type: 'income' }),
      tx({ date: '2026-10-31', amount: 999 }),
    ])
    expect(t).toEqual([
      { month: '2026-11', income: 0, expense: 10 },
      { month: '2026-12', income: 0, expense: 0 },
      { month: '2027-01', income: 20, expense: 0 },
    ])
  })
})

describe('expenseChangeRatio', () => {
  it('前月 0 なら null', () => expect(expenseChangeRatio(100, 0)).toBeNull())
  it('増減率', () => expect(expenseChangeRatio(150, 100)).toBe(0.5))
})

describe('filterTransactions', () => {
  const txs = [
    tx({ date: '2026-12-01', memo: 'スーパー' }),
    tx({ date: '2026-12-10', memo: 'コンビニ', categoryId: 'cat-daily' }),
    tx({ date: '2026-12-20', memo: 'スーパー 2' }),
  ]
  it('期間・カテゴリ・メモで絞り込み、日付降順', () => {
    expect(filterTransactions(txs, { text: 'スーパー' }).map((t) => t.date)).toEqual(['2026-12-20', '2026-12-01'])
    expect(filterTransactions(txs, { categoryId: 'cat-daily' })).toHaveLength(1)
    expect(filterTransactions(txs, { from: '2026-12-05', to: '2026-12-15' })).toHaveLength(1)
  })
})
