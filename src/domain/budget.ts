import { addDays, yearMonthOf } from './date'
import type { Budget, IsoDate, Transaction, YearMonth } from './types'

/** その月に適用する予算 (円)。予算なしは null */
export const budgetFor = (month: YearMonth, budgets: readonly Budget[]): number | null =>
  budgets.reduce<Budget | null>((a, b) => (b.fromMonth <= month && (a === null || b.fromMonth > a.fromMonth) ? b : a), null)
    ?.amount || null

const daysInMonth = (month: YearMonth) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

export interface BudgetStatus {
  remaining: number
  /** 経過日数 (当日を含む) で日割りした支出の目安 */
  pace: number
  /** 0〜1。月の経過割合 */
  elapsed: number
}

export const budgetStatus = (budget: number, spent: number, today: IsoDate): BudgetStatus => {
  const elapsed = Number(today.slice(8)) / daysInMonth(yearMonthOf(today))
  return { remaining: budget - spent, pace: Math.round(budget * elapsed), elapsed }
}

/** 当日を含む直近 n 日間の、日別の支出 (古い順) */
export const dailyExpenses = (today: IsoDate, n: number, txs: readonly Transaction[]): Array<{ date: IsoDate; amount: number }> => {
  const days = new Map(Array.from({ length: n }, (_, i) => [addDays(today, i - n + 1), 0]))
  for (const t of txs)
    if (t.type === 'expense' && t.deletedAt === null && days.has(t.date)) days.set(t.date, days.get(t.date)! + t.amount)
  return [...days].map(([date, amount]) => ({ date, amount }))
}
