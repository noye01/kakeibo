import { describe, expect, it } from 'vitest'
import { mergeById, parseBackup, buildBackup } from '../src/domain/backup'
import { transactionsToCsv } from '../src/domain/csv'
import { addMonths, isIsoDate } from '../src/domain/date'
import { defaultCategories } from '../src/domain/defaults'
import { parseAmount } from '../src/domain/money'
import { generateRecurring } from '../src/domain/recurring'
import type { RecurringRule, Transaction } from '../src/domain/types'

describe('parseAmount', () => {
  it.each([
    ['1200', 1200],
    ['1,200', 1200],
    ['１２００', 1200],
    ['¥3,000', 3000],
    ['0', null],
    ['-5', null],
    ['12.5', null],
    ['', null],
    ['99999999999999999999', null],
  ])('%s → %s', (input, expected) => expect(parseAmount(input)).toBe(expected))
})

describe('date', () => {
  it('addMonths は年をまたぐ', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
    expect(addMonths('2026-03', -14)).toBe('2025-01')
  })
  it('isIsoDate は実在日のみ', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2026-02-29')).toBe(false)
    expect(isIsoDate('2026-2-1')).toBe(false)
  })
})

const rule = (p: Partial<RecurringRule>): RecurringRule => ({
  id: 'r1', dayOfMonth: 25, type: 'expense', amount: 80000, categoryId: 'cat-housing', memo: '家賃',
  active: true, lastGenerated: null, updatedAt: 0, deletedAt: null, ...p,
})

describe('generateRecurring', () => {
  it('日付到来前は生成しない', () => {
    expect(generateRecurring([rule({})], '2026-12-24').transactions).toHaveLength(0)
  })
  it('未生成の月をまとめて生成し、最終生成月を返す', () => {
    const g = generateRecurring([rule({ lastGenerated: '2026-10' })], '2027-01-26')
    expect(g.transactions.map((t) => t.date)).toEqual(['2026-11-25', '2026-12-25', '2027-01-25'])
    expect(g.lastGenerated.get('r1')).toBe('2027-01')
  })
  it('無効・削除済みルールは対象外', () => {
    expect(generateRecurring([rule({ active: false }), rule({ id: 'r2', deletedAt: 1 })], '2026-12-31').transactions).toHaveLength(0)
  })
})

const t = (p: Partial<Transaction>): Transaction => ({
  id: 'a', date: '2026-12-01', type: 'expense', amount: 100, categoryId: 'cat-food', memo: '',
  createdAt: 1, updatedAt: 1, deletedAt: null, ...p,
})

describe('backup', () => {
  it('version 1 のファイルを読み込める', () => {
    const { backup } = parseBackup('{"format":"kakeibo-backup","version":1,"exportedAt":1,"transactions":[],"categories":[],"recurringRules":[]}')
    expect(backup.inboxItems).toEqual([])
    expect(backup.merchantRules).toEqual([])
  })

  it('ラウンドトリップし、不正レコードは除外件数に数える', () => {
    const b = buildBackup({ transactions: [t({})], categories: defaultCategories(), recurringRules: [], inboxItems: [], merchantRules: [], accounts: [], balanceSnapshots: [], transfers: [], budgets: [], cardBenefits: [], savingGoals: [], loans: [] }, 5)
    const json = JSON.stringify({ ...b, transactions: [...b.transactions, { ...t({}), amount: -1 }, 'x'] })
    const r = parseBackup(json)
    expect(r.backup.transactions).toEqual([t({})])
    expect(r.backup.categories).toHaveLength(11)
    expect(r.rejected).toBe(2)
  })
  it('形式違いは例外', () => {
    expect(() => parseBackup('{')).toThrow()
    expect(() => parseBackup('{"format":"other"}')).toThrow()
    expect(() => parseBackup('{"format":"kakeibo-backup","version":99}')).toThrow()
  })
  it('mergeById は updatedAt が新しい方を採用', () => {
    const { merged, changed } = mergeById(
      [t({ id: 'a', updatedAt: 5, amount: 1 }), t({ id: 'b', updatedAt: 5 })],
      [t({ id: 'a', updatedAt: 9, amount: 2 }), t({ id: 'b', updatedAt: 3 }), t({ id: 'c' })],
    )
    expect(changed.map((x) => x.id)).toEqual(['a', 'c'])
    expect(merged.find((x) => x.id === 'a')?.amount).toBe(2)
    expect(merged).toHaveLength(3)
  })
})

describe('csv', () => {
  it('BOM 付き、エスケープ、削除済み除外、日付昇順', () => {
    const csv = transactionsToCsv(
      [t({ id: 'x', date: '2026-12-02', memo: 'a,"b"' }), t({ id: 'y', date: '2026-12-01' }), t({ id: 'z', deletedAt: 1 })],
      defaultCategories(),
    )
    expect(csv).toBe('﻿日付,区分,金額,カテゴリ,メモ\r\n2026-12-01,支出,100,食費,\r\n2026-12-02,支出,100,食費,"a,""b"""\r\n')
  })
})
