import { describe, expect, it } from 'vitest'
import { duplicateCandidates, frequentInputs } from '../src/domain/suggest'
import type { Transaction } from '../src/domain/types'

const tx = (id: string, p: Partial<Transaction> = {}): Transaction => ({
  id, date: '2026-12-01', type: 'expense', amount: 500, categoryId: 'c', memo: '昼食', createdAt: 0, updatedAt: 0, deletedAt: null, ...p,
})

describe('よく使う入力', () => {
  it('2 回以上の組み合わせを件数順に返し、削除済みと定期取引を除く', () => {
    const coffee = { memo: 'コーヒー', amount: 200 }
    const r = frequentInputs(
      [tx('1'), tx('2'), tx('3', coffee), tx('4', coffee), tx('5', coffee), tx('6', { memo: '1 回だけ' }),
        tx('7', { memo: '削除', deletedAt: 1 }), tx('8', { memo: '削除' }),
        tx('rec-a-2026-11', { memo: '家賃' }), tx('rec-a-2026-12', { memo: '家賃' })],
      4,
    )
    expect(r.map((f) => f.memo)).toEqual(['コーヒー', '昼食'])
    expect(frequentInputs([tx('1'), tx('2')], 0)).toEqual([])
  })
})

describe('重複の候補', () => {
  it('入力者が違い、日付・区分・金額が同じ取引だけを 1 対 1 で組にする', () => {
    const pairs = duplicateCandidates([
      tx('1', { createdBy: 'A' }), tx('2', { createdBy: 'B', memo: '' }), tx('3', { createdBy: 'A' }),
      tx('4', { createdBy: 'A', amount: 9 }), tx('5', { createdBy: 'A', amount: 9 }),
      tx('6', { amount: 7 }), tx('7', { createdBy: 'B', amount: 7 }),
      tx('8', { createdBy: 'A', amount: 6 }), tx('9', { createdBy: 'B', amount: 6, deletedAt: 1 }),
    ])
    expect(pairs.map((p) => p.map((t) => t.id))).toEqual([['1', '2']])
  })
})
