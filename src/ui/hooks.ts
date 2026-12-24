import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { Category, Transaction, TxType } from '../domain/types'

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
