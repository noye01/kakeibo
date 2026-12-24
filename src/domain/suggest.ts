import { isRecurringId } from './recurring'
import type { Transaction } from './types'

const isManual = (t: Transaction) => t.deletedAt === null && !isRecurringId(t.id)

export type FrequentInput = Pick<Transaction, 'type' | 'categoryId' | 'memo' | 'amount'>

/** よく使う入力 (区分・カテゴリ・メモ・金額が同じ取引が 2 件以上)。件数の多い順 */
export const frequentInputs = (txs: readonly Transaction[], limit: number): FrequentInput[] => {
  const groups = new Map<string, { input: FrequentInput; count: number; last: string }>()
  for (const t of txs.filter(isManual)) {
    const { type, categoryId, memo, amount, date } = t
    const key = JSON.stringify([type, categoryId, memo, amount])
    const g = groups.get(key)
    if (g) {
      g.count++
      if (date > g.last) g.last = date
    } else groups.set(key, { input: { type, categoryId, memo, amount }, count: 1, last: date })
  }
  return [...groups.values()]
    .filter((g) => g.count >= 2)
    .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))
    .slice(0, limit)
    .map((g) => g.input)
}

export const duplicateKey = (pair: readonly [Transaction, Transaction]) => pair.map((t) => t.id).sort().join('|')

/** 別の人が入力した、日付・区分・金額が同じ取引の組。同じ支払いを 2 人とも入力した可能性がある */
export const duplicateCandidates = (txs: readonly Transaction[]): Array<[Transaction, Transaction]> => {
  const groups = new Map<string, Transaction[]>()
  for (const t of txs.filter(isManual)) {
    if (t.createdBy === undefined) continue
    const key = `${t.date}|${t.type}|${t.amount}`
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  return [...groups.values()].flatMap((g) => {
    const a = g[0]!
    const mine = g.filter((t) => t.createdBy === a.createdBy)
    const others = g.filter((t) => t.createdBy !== a.createdBy)
    return mine.slice(0, others.length).map((t, i): [Transaction, Transaction] => [t, others[i]!])
  })
}
