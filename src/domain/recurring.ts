import { addMonths, yearMonthOf } from './date'
import type { IsoDate, RecurringRule, Transaction, YearMonth } from './types'

const pad = (n: number) => String(n).padStart(2, '0')

export interface Generated {
  transactions: Array<Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>>
  /** ルール ID → 生成済み最終月 */
  lastGenerated: Map<string, YearMonth>
}

/**
 * 有効な定期ルールから、未生成かつ日付が today 以前の取引を作る。
 * 初回 (lastGenerated が null) はルール作成月以降ではなく当月のみを対象とする。
 */
export const generateRecurring = (rules: readonly RecurringRule[], today: IsoDate): Generated => {
  const thisMonth = yearMonthOf(today)
  const out: Generated = { transactions: [], lastGenerated: new Map() }
  for (const r of rules) {
    if (!r.active || r.deletedAt !== null) continue
    let ym = r.lastGenerated ? addMonths(r.lastGenerated, 1) : thisMonth
    let last: YearMonth | null = null
    for (; ym <= thisMonth; ym = addMonths(ym, 1)) {
      const date = `${ym}-${pad(r.dayOfMonth)}`
      if (date > today) break
      out.transactions.push({
        date,
        type: r.type,
        amount: r.amount,
        categoryId: r.categoryId,
        memo: r.memo,
        deletedAt: null,
      })
      last = ym
    }
    if (last) out.lastGenerated.set(r.id, last)
  }
  return out
}
