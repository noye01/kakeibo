import { isIsoDate } from './date'
import { isValidAmount } from './money'
import type { Category, InboxItem, MerchantRule, RecurringRule, Transaction } from './types'

export const BACKUP_FORMAT = 'kakeibo-backup'
export const BACKUP_VERSION = 2

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: number
  transactions: Transaction[]
  categories: Category[]
  recurringRules: RecurringRule[]
  /** version 2 で追加。version 1 のファイルでは空になる */
  inboxItems: InboxItem[]
  merchantRules: MerchantRule[]
}

export const buildBackup = (
  data: Omit<Backup, 'format' | 'version' | 'exportedAt'>,
  now: number,
): Backup => ({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now, ...data })

type Rec = Record<string, unknown>
const isObj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isType = (v: unknown) => v === 'income' || v === 'expense'
const isDeleted = (v: unknown) => v === null || isNum(v)

export const isTransaction = (v: unknown): v is Transaction =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isIsoDate(v.date) &&
  isType(v.type) &&
  isValidAmount(v.amount) &&
  isStr(v.categoryId) &&
  isStr(v.memo) &&
  isNum(v.createdAt) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt) &&
  (v.unconfirmed === undefined || typeof v.unconfirmed === 'boolean') &&
  (v.createdBy === undefined || isStr(v.createdBy))

export const isCategory = (v: unknown): v is Category =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.name) &&
  isType(v.type) &&
  isNum(v.sortOrder) &&
  typeof v.hidden === 'boolean' &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

export const isRecurringRule = (v: unknown): v is RecurringRule =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  Number.isInteger(v.dayOfMonth) && (v.dayOfMonth as number) >= 1 && (v.dayOfMonth as number) <= 28 &&
  isType(v.type) &&
  isValidAmount(v.amount) &&
  isStr(v.categoryId) &&
  isStr(v.memo) &&
  typeof v.active === 'boolean' &&
  (v.lastGenerated === null || (isStr(v.lastGenerated) && /^\d{4}-\d{2}$/.test(v.lastGenerated))) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

const SOURCES: readonly unknown[] = ['paypay-notice', 'smbc-vpass-notice', 'smbc-bank-notice']
const STATUSES: readonly unknown[] = ['pending', 'accepted', 'ignored', 'merged']
const isNullableStr = (v: unknown) => v === null || isStr(v)

export const isInboxItem = (v: unknown): v is InboxItem =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  SOURCES.includes(v.source) &&
  isStr(v.sourceKey) &&
  isIsoDate(v.date) &&
  (v.amount === null || isValidAmount(v.amount)) &&
  isType(v.type) &&
  isStr(v.merchant) &&
  isStr(v.suggestedCategoryId) &&
  STATUSES.includes(v.status) &&
  isNullableStr(v.mergedInto) &&
  isNullableStr(v.transactionId) &&
  isNullableStr(v.groupId) &&
  isStr(v.rawText) &&
  isNum(v.updatedAt)

export const isMerchantRule = (v: unknown): v is MerchantRule =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.merchantKey) && v.merchantKey.length > 0 &&
  isStr(v.categoryId) &&
  isNum(v.updatedAt)

export interface ParseResult {
  backup: Backup
  /** 検証に失敗し除外したレコード数 */
  rejected: number
}

/** JSON 文字列を検証する。形式自体が不正なら例外、レコード単位の不正は除外して件数を返す */
export const parseBackup = (json: string): ParseResult => {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('JSON として読み込めません')
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new Error('家計簿のバックアップ形式ではありません')
  if (!isNum(raw.version) || raw.version > BACKUP_VERSION)
    throw new Error(`未対応のバージョンです (${String(raw.version)})`)
  let rejected = 0
  const pick = <T,>(v: unknown, guard: (x: unknown) => x is T): T[] => {
    if (!Array.isArray(v)) return []
    const ok = v.filter(guard)
    rejected += v.length - ok.length
    return ok
  }
  return {
    backup: {
      format: BACKUP_FORMAT,
      version: raw.version,
      exportedAt: isNum(raw.exportedAt) ? raw.exportedAt : 0,
      transactions: pick(raw.transactions, isTransaction),
      categories: pick(raw.categories, isCategory),
      recurringRules: pick(raw.recurringRules, isRecurringRule),
      inboxItems: pick(raw.inboxItems, isInboxItem),
      merchantRules: pick(raw.merchantRules, isMerchantRule),
    },
    rejected,
  }
}

/** ID 単位のマージ。既定は last-write-wins で、updatedAt が同値なら既存を残す */
export const mergeById = <T extends { id: string; updatedAt: number }>(
  current: readonly T[],
  incoming: readonly T[],
  merge: (cur: T, inc: T) => T = (cur, inc) => (inc.updatedAt > cur.updatedAt ? inc : cur),
): { merged: T[]; changed: T[] } => {
  const map = new Map(current.map((r) => [r.id, r]))
  const changed: T[] = []
  for (const r of incoming) {
    const cur = map.get(r.id)
    const next = cur ? merge(cur, r) : r
    if (next === cur) continue
    map.set(r.id, next)
    changed.push(next)
  }
  return { merged: [...map.values()], changed }
}
