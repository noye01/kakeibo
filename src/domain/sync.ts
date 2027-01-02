import type { Account, BalanceSnapshot, Budget, CardBenefit, Category, InboxItem, Loan, MerchantRule, Payslip, RecurringRule, SavingGoal, Transaction, Transfer } from './types'

/** 同期対象のレコード種別。Dexie のテーブル名と一致させる */
export interface SyncRecords {
  transactions: Transaction
  categories: Category
  recurringRules: RecurringRule
  inboxItems: InboxItem
  merchantRules: MerchantRule
  accounts: Account
  balanceSnapshots: BalanceSnapshot
  transfers: Transfer
  budgets: Budget
  cardBenefits: CardBenefit
  savingGoals: SavingGoal
  loans: Loan
  payslips: Payslip
}
export type SyncKind = keyof SyncRecords
export const SYNC_KINDS: readonly SyncKind[] = [
  'transactions', 'categories', 'recurringRules', 'inboxItems', 'merchantRules',
  'accounts', 'balanceSnapshots', 'transfers', 'budgets', 'cardBenefits', 'savingGoals', 'loans', 'payslips',
]
/** 持ち主 (record.member) の端末と自宅の PC だけで扱う種別。サーバーは、ほかの人の端末に存在も知らせない */
export const isPrivateKind = (kind: SyncKind): kind is 'payslips' => kind === 'payslips'
export type SyncChange = { [K in SyncKind]: { kind: K; record: SyncRecords[K] } }[SyncKind]

export interface SyncRequest {
  /** 前回同期したサーバーのデータベース ID。初回は null */
  serverId: string | null
  /** 前回受け取った連番。初回は 0 */
  cursor: number
  changes: SyncChange[]
}

export interface SyncResponse {
  serverId: string
  /** サーバーのデータベースが入れ替わった。端末は全レコードを再送する */
  reset: boolean
  cursor: number
  changes: SyncChange[]
  /** 続きがある。端末は cursor を進めて再度呼ぶ */
  more: boolean
  /** 検証に失敗し保存しなかったレコード */
  rejected: Array<{ kind: string; id: string }>
  /** この端末の利用者名 */
  member: string
}

interface Mergeable {
  id: string
  updatedAt: number
}

export const maxMonth = (a: string | null, b: string | null) => (a === null ? b : b === null || a > b ? a : b)

/**
 * レコード単位の last-write-wins。updatedAt が同値なら current を残す。
 * RecurringRule.lastGenerated は updatedAt と独立に大きい方を採る (自動生成が相手のルール編集を上書きしないため)。
 * 変化がなければ current をそのまま返す。
 */
export const mergeRecord = <T extends Mergeable>(kind: SyncKind, current: T | undefined, incoming: T): T => {
  if (!current) return incoming
  const winner = incoming.updatedAt > current.updatedAt ? incoming : current
  if (kind !== 'recurringRules') return winner
  const last = maxMonth(
    (current as unknown as RecurringRule).lastGenerated,
    (incoming as unknown as RecurringRule).lastGenerated,
  )
  return (winner as unknown as RecurringRule).lastGenerated === last ? winner : { ...winner, lastGenerated: last }
}
