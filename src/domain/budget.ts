import { addDays, daysInMonth, yearMonthOf } from './date'
import { isRecurringId } from './recurring'
import type { Budget, IsoDate, RecurringRule, Transaction, YearMonth } from './types'

/** その月に適用する予算 (円)。予算なしは null */
export const budgetFor = (month: YearMonth, budgets: readonly Budget[]): number | null =>
  budgets.reduce<Budget | null>((a, b) => (b.fromMonth <= month && (a === null || b.fromMonth > a.fromMonth) ? b : a), null)
    ?.amount || null

/** good: 余裕がある / warn: 使うペースが早い / bad: 予算を超えた */
export type BudgetState = 'good' | 'warn' | 'bad'

/** 1 日に使える額が、月の初めのこの割合を下回ったら注意とする */
const WARN_BELOW = 0.8

/**
 * 今月の使い方。家賃などの定期の支払いは、日割りにできないため計算から除く。
 * まだ登録していない今月の分も、使う予定として引く
 */
export const budgetState = (budget: number, today: IsoDate, txs: readonly Transaction[], rules: readonly RecurringRule[]): BudgetState => {
  const month = yearMonthOf(today)
  let fixed = 0
  let spent = 0
  for (const t of txs)
    if (t.type === 'expense' && t.deletedAt === null && yearMonthOf(t.date) === month)
      if (isRecurringId(t.id)) fixed += t.amount
      else spent += t.amount
  if (fixed + spent > budget) return 'bad'
  for (const r of rules) if (r.active && r.deletedAt === null && r.type === 'expense' && (r.lastGenerated ?? '') < month) fixed += r.amount
  const days = daysInMonth(month)
  const free = budget - fixed
  return (free - spent) / (days - Number(today.slice(8)) + 1) < (free / days) * WARN_BELOW || free - spent < 0 ? 'warn' : 'good'
}

/** 当日を含む直近 n 日間の、日別の支出 (古い順) */
export const dailyExpenses = (today: IsoDate, n: number, txs: readonly Transaction[]): Array<{ date: IsoDate; amount: number }> => {
  const days = new Map(Array.from({ length: n }, (_, i) => [addDays(today, i - n + 1), 0]))
  for (const t of txs)
    if (t.type === 'expense' && t.deletedAt === null && days.has(t.date)) days.set(t.date, days.get(t.date)! + t.amount)
  return [...days].map(([date, amount]) => ({ date, amount }))
}
