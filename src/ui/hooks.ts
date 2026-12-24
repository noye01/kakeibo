import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { Category, InboxItem, Transaction, TxType } from '../domain/types'

const EMPTY: never[] = []

export const useCategories = (): Category[] =>
  useLiveQuery(async () => (await db.categories.orderBy('sortOrder').toArray()).filter((c) => c.deletedAt === null)) ??
  EMPTY

export const useVisibleCategories = (type: TxType): Category[] =>
  useCategories().filter((c) => c.type === type && !c.hidden)

/** from〜to (YYYY-MM-DD, 両端含む) の取引 */
export const useTransactionsBetween = (from: string, to: string): Transaction[] =>
  useLiveQuery(() => db.transactions.where('date').between(from, to, true, true).toArray(), [from, to]) ?? EMPTY

export const useRecurringRules = () =>
  useLiveQuery(async () => (await db.recurringRules.toArray()).filter((r) => r.deletedAt === null)) ?? EMPTY

const RECENT_MERGE_MS = 7 * 86_400_000

/** 画面での対応が要る自動記録 */
export const useInbox = (): { unconfirmed: Transaction[]; pending: InboxItem[]; merged: InboxItem[] } =>
  useLiveQuery(async () => {
    const accepted = await db.inboxItems.where('status').equals('accepted').toArray()
    const txs = await db.transactions.bulkGet(accepted.flatMap((i) => (i.transactionId ? [i.transactionId] : [])))
    const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)
    const since = Date.now() - RECENT_MERGE_MS
    return {
      unconfirmed: txs
        .filter((t): t is Transaction => t !== undefined && t.unconfirmed === true && t.deletedAt === null)
        .sort(byDateDesc),
      pending: (await db.inboxItems.where('status').equals('pending').toArray()).sort(byDateDesc),
      merged: (await db.inboxItems.where('status').equals('merged').toArray())
        .filter((i) => i.updatedAt >= since)
        .sort(byDateDesc),
    }
  }) ?? { unconfirmed: EMPTY, pending: EMPTY, merged: EMPTY }
