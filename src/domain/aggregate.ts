import { monthRange, addMonths, yearMonthOf } from './date'
import type { Category, Transaction, YearMonth } from './types'

export interface CategoryTotal {
  categoryId: string
  name: string
  amount: number
  /** 0〜1 */
  ratio: number
}

export interface MonthlySummary {
  month: YearMonth
  income: number
  expense: number
  balance: number
  expenseByCategory: CategoryTotal[]
  incomeByCategory: CategoryTotal[]
}

export interface MonthTotals {
  month: YearMonth
  income: number
  expense: number
}

const live = (txs: readonly Transaction[]) => txs.filter((t) => t.deletedAt === null)

const byCategory = (
  txs: readonly Transaction[],
  categories: ReadonlyMap<string, Category>,
): CategoryTotal[] => {
  const sums = new Map<string, number>()
  for (const t of txs) sums.set(t.categoryId, (sums.get(t.categoryId) ?? 0) + t.amount)
  const total = [...sums.values()].reduce((a, b) => a + b, 0)
  return [...sums.entries()]
    .map(([categoryId, amount]) => ({
      categoryId,
      name: categories.get(categoryId)?.name ?? '(未分類)',
      amount,
      ratio: total === 0 ? 0 : amount / total,
    }))
    .sort((a, b) => b.amount - a.amount)
}

export const summarizeMonth = (
  month: YearMonth,
  txs: readonly Transaction[],
  categories: readonly Category[],
): MonthlySummary => {
  const catMap = new Map(categories.map((c) => [c.id, c]))
  const inMonth = live(txs).filter((t) => yearMonthOf(t.date) === month)
  const incomes = inMonth.filter((t) => t.type === 'income')
  const expenses = inMonth.filter((t) => t.type === 'expense')
  const income = incomes.reduce((a, t) => a + t.amount, 0)
  const expense = expenses.reduce((a, t) => a + t.amount, 0)
  return {
    month,
    income,
    expense,
    balance: income - expense,
    expenseByCategory: byCategory(expenses, catMap),
    incomeByCategory: byCategory(incomes, catMap),
  }
}

/** end を含む直近 n か月の収支推移 (古い順) */
export const monthlyTrend = (
  end: YearMonth,
  n: number,
  txs: readonly Transaction[],
): MonthTotals[] => {
  const months = monthRange(addMonths(end, -(n - 1)), end)
  const acc = new Map<YearMonth, MonthTotals>(
    months.map((m) => [m, { month: m, income: 0, expense: 0 }]),
  )
  for (const t of live(txs)) {
    const row = acc.get(yearMonthOf(t.date))
    if (!row) continue
    if (t.type === 'income') row.income += t.amount
    else row.expense += t.amount
  }
  return months.map((m) => acc.get(m)!)
}

/** 前月比 (支出)。前月が 0 の場合は null */
export const expenseChangeRatio = (current: number, previous: number): number | null =>
  previous === 0 ? null : (current - previous) / previous

export interface TxFilter {
  from?: string
  to?: string
  categoryId?: string
  text?: string
}

export const filterTransactions = (
  txs: readonly Transaction[],
  f: TxFilter,
): Transaction[] => {
  const q = f.text?.trim().toLowerCase()
  return live(txs)
    .filter(
      (t) =>
        (!f.from || t.date >= f.from) &&
        (!f.to || t.date <= f.to) &&
        (!f.categoryId || t.categoryId === f.categoryId) &&
        (!q || t.memo.toLowerCase().includes(q)),
    )
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))
}
