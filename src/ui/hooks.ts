import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useSyncExternalStore } from 'react'
import { db, type SyncState } from '../db/db'
import { addDays, currentYearMonth, today } from '../domain/date'
import { accountBalance, type AccountBalance } from '../domain/accounts'
import { cardHistoryStart, DEFAULT_CARD } from '../domain/cards'
import type { Account, Budget, CardBenefit, Category, InboxItem, SavingGoal, Transaction, Transfer, TxType } from '../domain/types'
import { syncStatus, type SyncStatus } from '../sync/client'

const EMPTY: never[] = []

/** 削除済みを含む。相手が削除したカテゴリも、それを使う取引には元の名称を表示する */
export const useAllCategories = (): Category[] => useLiveQuery(() => db.categories.orderBy('sortOrder').toArray()) ?? EMPTY

export const useCategories = (): Category[] => {
  const all = useAllCategories()
  return useMemo(() => all.filter((c) => c.deletedAt === null), [all])
}

/** ID → 名称 (削除済みを含む) */
export const useCategoryNames = (): Map<string, string> => {
  const all = useAllCategories()
  return useMemo(() => new Map(all.map((c) => [c.id, c.name])), [all])
}

export const useVisibleCategories = (type: TxType): Category[] =>
  useCategories().filter((c) => c.type === type && !c.hidden)

/** from〜to (YYYY-MM-DD, 両端含む) の取引 */
export const useTransactionsBetween = (from: string, to: string): Transaction[] =>
  useLiveQuery(() => db.transactions.where('date').between(from, to, true, true).toArray(), [from, to]) ?? EMPTY

const RECENT_DAYS = 90
export const useRecentTransactions = (): Transaction[] =>
  useLiveQuery(() => db.transactions.where('date').aboveOrEqual(addDays(today(), -RECENT_DAYS)).toArray()) ?? EMPTY

/** 同期の状態。state は、未登録の端末と、読み込みが終わるまでの間は undefined */
export const useSync = (): SyncStatus & { state: SyncState | undefined; loaded: boolean; unsent: number } => {
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get)
  const stored = useLiveQuery(async () => ({ state: await db.meta.get('sync'), unsent: await db.outbox.count() }))
  return { ...status, state: stored?.state, loaded: stored !== undefined, unsent: stored?.unsent ?? 0 }
}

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

export const useAccounts = (): Account[] =>
  useLiveQuery(async () => (await db.accounts.toArray()).filter((a) => a.deletedAt === null)) ?? EMPTY

/** 口座 ID → 残高。残高の記録がない口座は含まない */
export const useBalances = (): Map<string, AccountBalance> =>
  useLiveQuery(async () => {
    const snapshots = await db.balanceSnapshots.toArray()
    const since = snapshots.map((s) => s.date).sort()[0]
    if (!since) return new Map<string, AccountBalance>()
    const txs = await db.transactions.where('date').above(since).toArray()
    const transfers = await db.transfers.where('date').above(since).toArray()
    return new Map(
      [...new Set(snapshots.map((s) => s.accountId))].map((id) => [id, accountBalance(id, snapshots, txs, transfers)!]),
    )
  }) ?? NO_BALANCES
const NO_BALANCES = new Map<string, AccountBalance>()

export const useRecentTransfers = (): Transfer[] =>
  useLiveQuery(async () =>
    (await db.transfers.where('date').aboveOrEqual(addDays(today(), -RECENT_DAYS)).reverse().sortBy('date')).filter((t) => t.deletedAt === null),
  ) ?? EMPTY

export const useCards = (): Account[] => useAccounts().filter((a) => a.kind === 'card')

/** カードの集計に使う取引と特典 */
export const useCardActivity = (): { txs: Transaction[]; benefits: CardBenefit[] } =>
  useLiveQuery(async () => {
    const cards = await db.accounts.filter((a) => a.kind === 'card' && a.deletedAt === null).toArray()
    if (cards.length === 0) return NO_ACTIVITY
    const from = cardHistoryStart(cards.map((a) => a.card ?? DEFAULT_CARD), today())
    return {
      txs: await db.transactions.where('date').aboveOrEqual(from).filter((t) => t.accountId !== undefined).toArray(),
      benefits: await db.cardBenefits.filter((b) => b.deletedAt === null).toArray(),
    }
  }) ?? NO_ACTIVITY
const NO_ACTIVITY: { txs: Transaction[]; benefits: CardBenefit[] } = { txs: EMPTY, benefits: EMPTY }

/** 今月のカード利用通知のうち、どのカードか決まっていない支払いの件数 */
export const useUnassignedCardPayments = (): number =>
  useLiveQuery(async () => {
    const items = await db.inboxItems
      .where('date')
      .aboveOrEqual(`${currentYearMonth()}-01`)
      .filter((i) => i.source === 'smbc-vpass-notice' && i.status === 'accepted' && i.transactionId !== null)
      .toArray()
    const txs = await db.transactions.bulkGet(items.map((i) => i.transactionId!))
    return txs.filter((t) => t && t.deletedAt === null && !t.accountId).length
  }) ?? 0

/** undefined は読み込み中 */
export const useBudgets = (): Budget[] | undefined => useLiveQuery(() => db.budgets.toArray())

export const useGoals = (): SavingGoal[] =>
  useLiveQuery(async () => (await db.savingGoals.toArray()).filter((g) => g.deletedAt === null)) ?? EMPTY
