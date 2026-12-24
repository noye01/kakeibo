import { isIsoDate } from './date'
import { isValidAmount } from './money'
import type { Category, RecurringRule, Transaction } from './types'

export const BACKUP_FORMAT = 'kakeibo-backup'
export const BACKUP_VERSION = 1

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: number
  transactions: Transaction[]
  categories: Category[]
  recurringRules: RecurringRule[]
}

export const buildBackup = (
  data: Pick<Backup, 'transactions' | 'categories' | 'recurringRules'>,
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
  isDeleted(v.deletedAt)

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
    },
    rejected,
  }
}

/** ID 単位の last-write-wins。updatedAt が同値なら既存を残す */
export const mergeById = <T extends { id: string; updatedAt: number }>(
  current: readonly T[],
  incoming: readonly T[],
): { merged: T[]; changed: T[] } => {
  const map = new Map(current.map((r) => [r.id, r]))
  const changed: T[] = []
  for (const r of incoming) {
    const cur = map.get(r.id)
    if (!cur || r.updatedAt > cur.updatedAt) {
      map.set(r.id, r)
      changed.push(r)
    }
  }
  return { merged: [...map.values()], changed }
}
