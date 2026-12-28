import type { Account, AccountKind, BalanceSnapshot, IsoDate, Transaction, Transfer } from './types'

export const KIND_LABEL: Record<AccountKind, string> = { bank: '銀行', card: 'カード', securities: '証券', emoney: '電子マネー' }

export interface AccountBalance {
  amount: number
  /** 基準にした残高の日付 */
  asOf: IsoDate
}

/** 最新の残高に、翌日以降の取引と振替を加減する。残高の記録がなければ null */
export const accountBalance = (
  accountId: string,
  snapshots: readonly BalanceSnapshot[],
  transactions: readonly Transaction[],
  transfers: readonly Transfer[],
): AccountBalance | null => {
  const base = snapshots
    .filter((s) => s.accountId === accountId)
    .reduce<BalanceSnapshot | null>((a, s) => (a === null || s.date > a.date ? s : a), null)
  if (!base) return null
  let amount = base.amount
  for (const t of transactions)
    if (t.accountId === accountId && t.deletedAt === null && t.date > base.date) amount += t.type === 'income' ? t.amount : -t.amount
  for (const t of transfers) {
    if (t.deletedAt !== null || t.date <= base.date) continue
    if (t.fromAccountId === accountId) amount -= t.amount
    if (t.toAccountId === accountId) amount += t.amount
  }
  return { amount, asOf: base.date }
}

/** カードを除く口座の合計。カードの利用額は資産ではない */
export const totalAssets = (accounts: readonly Account[], balances: ReadonlyMap<string, AccountBalance>): number =>
  accounts.reduce((sum, a) => sum + (a.kind === 'card' ? 0 : (balances.get(a.id)?.amount ?? 0)), 0)
