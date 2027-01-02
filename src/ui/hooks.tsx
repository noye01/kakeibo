import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { db, type SyncState } from '../db/db'
import { accountBalance, lacksCard, type AccountBalance } from '../domain/accounts'
import { addDays, currentYearMonth, today } from '../domain/date'
import { newestFirst } from '../domain/payslip'
import type {
  Account, BalanceSnapshot, Budget, CardBenefit, Category, InboxItem, IsoDate, Loan, Payslip, RecurringRule, SavingGoal, Transaction, Transfer, TxType,
} from '../domain/types'
import { repo } from './repo'
import { syncStatus, type SyncStatus } from '../sync/client'

/** 画面が使うデータ。まとめて読み込み、画面を切り替えたときに空の状態を挟まない */
interface Data {
  today: IsoDate
  /** 削除済みを含む */
  categories: Category[]
  /** 以下は、削除済みを含まない */
  txs: Transaction[]
  accounts: Account[]
  snapshots: BalanceSnapshot[]
  transfers: Transfer[]
  benefits: CardBenefit[]
  budgets: Budget[]
  goals: SavingGoal[]
  loans: Loan[]
  rules: RecurringRule[]
  /** この端末の利用者の分だけ。新しい順 */
  payslips: Payslip[]
  /** 口座 ID → 残高。残高の記録がない口座は含まない */
  balances: Map<string, AccountBalance>
  inbox: Inbox
}
export interface Inbox {
  unconfirmed: Transaction[]
  /** unconfirmed のうち、カードが決まっていない取引 */
  cardless: Set<string>
  pending: InboxItem[]
  merged: InboxItem[]
}

const DataContext = createContext<Data | null>(null)
export const useData = (): Data => useContext(DataContext)!

const alive = async <T extends { deletedAt?: number | null }>(list: Promise<T[]>) => (await list).filter((r) => !r.deletedAt)
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)

/** 日付が変わったら、開いたままでも今日の表示を更新する */
const useToday = (): IsoDate => {
  const [date, setDate] = useState(today)
  useEffect(() => {
    const refresh = () => setDate(today())
    const timer = setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return date
}

const RECENT_MERGE_MS = 7 * 86_400_000
const readInbox = async (): Promise<Inbox> => {
  const accepted = await db.inboxItems.where('status').equals('accepted').toArray()
  const txs = await db.transactions.bulkGet(accepted.flatMap((i) => (i.transactionId ? [i.transactionId] : [])))
  const byCard = new Set(accepted.filter((i) => lacksCard(i.source, undefined)).map((i) => i.transactionId))
  const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)
  const since = Date.now() - RECENT_MERGE_MS
  return {
    unconfirmed: txs.filter((t): t is Transaction => t !== undefined && t.unconfirmed === true && t.deletedAt === null).sort(byDateDesc),
    cardless: new Set(txs.flatMap((t) => (t && byCard.has(t.id) && !t.accountId ? [t.id] : []))),
    pending: (await db.inboxItems.where('status').equals('pending').toArray()).sort(byDateDesc),
    merged: (await db.inboxItems.where('status').equals('merged').toArray()).filter((i) => i.updatedAt >= since).sort(byDateDesc),
  }
}

/** 最初の読み込みが終わるまでは、中身を表示しない */
export function DataProvider({ children }: { children: ReactNode }) {
  const date = useToday()
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray())
  const txs = useLiveQuery(() => alive(db.transactions.toArray()))
  const accounts = useLiveQuery(async () => (await alive(db.accounts.toArray())).sort(byId))
  const snapshots = useLiveQuery(() => alive(db.balanceSnapshots.toArray()))
  const transfers = useLiveQuery(() => alive(db.transfers.toArray()))
  const benefits = useLiveQuery(() => alive(db.cardBenefits.toArray()))
  const budgets = useLiveQuery(() => db.budgets.toArray())
  const goals = useLiveQuery(async () => (await alive(db.savingGoals.toArray())).sort(byId))
  const loans = useLiveQuery(async () => (await alive(db.loans.toArray())).sort(byId))
  const rules = useLiveQuery(() => alive(db.recurringRules.toArray()))
  const payslips = useLiveQuery(async () => (await alive(repo.ownPayslips())).sort(newestFirst))
  const inbox = useLiveQuery(readInbox)
  const balances = useMemo(
    () =>
      new Map(
        [...new Set((snapshots ?? []).map((s) => s.accountId))].map((id) => [id, accountBalance(id, snapshots!, txs ?? [], transfers ?? [])!]),
      ),
    [snapshots, txs, transfers],
  )
  const data = useMemo(
    () =>
      categories && txs && accounts && snapshots && transfers && benefits && budgets && goals && loans && rules && payslips && inbox
        ? { today: date, categories, txs, accounts, snapshots, transfers, benefits, budgets, goals, loans, rules, payslips, balances, inbox }
        : null,
    [date, categories, txs, accounts, snapshots, transfers, benefits, budgets, goals, loans, rules, payslips, balances, inbox],
  )
  return data && <DataContext value={data}>{children}</DataContext>
}

/** 削除済みを含む。相手が削除したカテゴリも、それを使う取引には元の名称を表示する */
export const useAllCategories = (): Category[] => useData().categories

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
export const useTransactionsBetween = (from: string, to: string): Transaction[] => {
  const { txs } = useData()
  return useMemo(() => txs.filter((t) => t.date >= from && t.date <= to), [txs, from, to])
}

const RECENT_DAYS = 90
export const useRecentTransactions = (): Transaction[] => useTransactionsBetween(addDays(useData().today, -RECENT_DAYS), '9999-12-31')

/** 同期の状態。state は、未登録の端末と、読み込みが終わるまでの間は undefined */
export const useSync = (): SyncStatus & { state: SyncState | undefined; loaded: boolean; unsent: number } => {
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get)
  const stored = useLiveQuery(async () => ({ state: await db.meta.get('sync'), unsent: await db.outbox.count() }))
  return { ...status, state: stored?.state, loaded: stored !== undefined, unsent: stored?.unsent ?? 0 }
}

export const useRecurringRules = (): RecurringRule[] => useData().rules
export const useAccounts = (): Account[] => useData().accounts

export const useRecentTransfers = (): Transfer[] => {
  const { transfers, today } = useData()
  const since = addDays(today, -RECENT_DAYS)
  return useMemo(() => transfers.filter((t) => t.date >= since).sort((a, b) => b.date.localeCompare(a.date)), [transfers, since])
}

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
