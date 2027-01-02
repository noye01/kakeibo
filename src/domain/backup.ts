import { isIsoDate } from './date'
import { isValidAmount } from './money'
import type { Account, BalanceSnapshot, Budget, CardBenefit, Category, InboxItem, Loan, MerchantRule, Payslip, RecurringRule, SavingGoal, Transaction, Transfer } from './types'

export const BACKUP_FORMAT = 'kakeibo-backup'
export const BACKUP_VERSION = 6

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
  /** version 3 で追加 */
  accounts: Account[]
  balanceSnapshots: BalanceSnapshot[]
  transfers: Transfer[]
  /** version 4 で追加 */
  budgets: Budget[]
  cardBenefits: CardBenefit[]
  savingGoals: SavingGoal[]
  /** version 5 で追加 */
  loans: Loan[]
  /** version 6 で追加。書き出した人の分だけを含む */
  payslips: Payslip[]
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
const isOptStr = (v: unknown) => v === undefined || isStr(v)
const isOptBool = (v: unknown) => v === undefined || typeof v === 'boolean'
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
  isOptStr(v.accountId) &&
  isOptStr(v.viaAccountId) &&
  isOptStr(v.createdBy)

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
  isOptStr(v.accountId) &&
  typeof v.active === 'boolean' &&
  (v.lastGenerated === null || (isStr(v.lastGenerated) && /^\d{4}-\d{2}$/.test(v.lastGenerated))) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

const SOURCES: readonly unknown[] = ['paypay-notice', 'smbc-vpass-notice', 'smbc-bank-notice', 'smbc-debit-mail', 'suica-notice', 'csv']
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
  isOptStr(v.accountId) &&
  (v.reason === undefined || v.reason === 'transfer' || v.reason === 'duplicate') &&
  isOptStr(v.transferId) &&
  isStr(v.rawText) &&
  isNum(v.updatedAt)

export const isMerchantRule = (v: unknown): v is MerchantRule =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.merchantKey) && v.merchantKey.length > 0 &&
  isStr(v.categoryId) &&
  (v.transfer === undefined || (isObj(v.transfer) && isNullableStr(v.transfer.accountId))) &&
  isNum(v.updatedAt)

const isColumn = (v: unknown) => Number.isInteger(v) && (v as number) >= 0
const isNullableColumn = (v: unknown) => v === null || isColumn(v)
const isFormat = (v: unknown) =>
  isObj(v) && isStr(v.headerKey) && isObj(v.columns) &&
  isColumn(v.columns.date) && isColumn(v.columns.description) &&
  [v.columns.out, v.columns.in, v.columns.signed, v.columns.balance].every(isNullableColumn)

const isIntIn = (v: unknown, min: number, max: number) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max
const isYen = (v: unknown) => isIntIn(v, 0, Number.MAX_SAFE_INTEGER)
const isTarget = (v: unknown) =>
  isObj(v) && isValidAmount(v.amount) && isIsoDate(v.from) && isIsoDate(v.to) && v.from <= v.to
const isCardSettings = (v: unknown) =>
  isObj(v) &&
  (v.closingDay === null || isIntIn(v.closingDay, 1, 31)) &&
  (v.paymentDay === null || isIntIn(v.paymentDay, 1, 31)) &&
  isIntIn(v.paymentMonthOffset, 0, 2) &&
  isYen(v.annualFee) &&
  isIntIn(v.feeMonth, 1, 12) &&
  isIntIn(v.pointRateBp, 0, 10_000) &&
  (v.target === null || isTarget(v.target)) &&
  (v.noticeSource === null || v.noticeSource === 'smbc-vpass-notice')

/** 券面の画像の上限 (文字数)。640 x 404 の JPEG は、多くても 20 万文字ほど */
const PHOTO_MAX = 600_000
/** そのまま CSS に書くため、文字の種類まで確かめる */
const isPhoto = (v: unknown) => isStr(v) && v.length <= PHOTO_MAX && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v)

const KINDS: readonly unknown[] = ['bank', 'card', 'debit', 'emoney', 'touch', 'cash', 'securities', 'stock', 'other']

export const isAccount = (v: unknown): v is Account =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  KINDS.includes(v.kind) &&
  isStr(v.name) &&
  (v.format === null || isFormat(v.format)) &&
  (v.lastImportedOn === null || isIsoDate(v.lastImportedOn)) &&
  (v.card === undefined || isCardSettings(v.card)) &&
  isOptStr(v.linkedAccountId) &&
  (v.endedOn === undefined || isIsoDate(v.endedOn)) &&
  isOptBool(v.pinned) &&
  isOptBool(v.countOnCharge) &&
  (v.principal === undefined || isYen(v.principal)) &&
  isOptStr(v.face) &&
  (v.photo === undefined || isPhoto(v.photo)) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

export const isBalanceSnapshot = (v: unknown): v is BalanceSnapshot =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.accountId) &&
  isIsoDate(v.date) &&
  Number.isSafeInteger(v.amount) &&
  (v.source === 'csv' || v.source === 'manual') &&
  isNum(v.updatedAt) &&
  (v.deletedAt === undefined || isDeleted(v.deletedAt))

export const isTransfer = (v: unknown): v is Transfer =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isIsoDate(v.date) &&
  isValidAmount(v.amount) &&
  isNullableStr(v.fromAccountId) &&
  isNullableStr(v.toAccountId) &&
  isStr(v.sourceAccountId) &&
  isStr(v.memo) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

export const isBudget = (v: unknown): v is Budget =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.fromMonth) && isIsoDate(`${v.fromMonth}-01`) &&
  isYen(v.amount) &&
  isNum(v.updatedAt)

export const isCardBenefit = (v: unknown): v is CardBenefit =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.accountId) &&
  isIsoDate(v.date) &&
  isStr(v.name) &&
  isValidAmount(v.value) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

const GOAL_ICONS: readonly unknown[] = ['car', 'cat', 'trip', 'home']

export const isSavingGoal = (v: unknown): v is SavingGoal =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.name) &&
  isValidAmount(v.targetAmount) &&
  isYen(v.currentAmount) &&
  (v.monthlyAmount === undefined || isYen(v.monthlyAmount)) &&
  (v.icon === undefined || GOAL_ICONS.includes(v.icon)) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

const isBonus = (v: unknown) =>
  isObj(v) && isValidAmount(v.amount) &&
  Array.isArray(v.months) && v.months.length > 0 && new Set(v.months).size === v.months.length && v.months.every((m) => isIntIn(m, 1, 12))

export const isLoan = (v: unknown): v is Loan =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isStr(v.name) &&
  isYen(v.balance) &&
  isIsoDate(v.balanceOn) &&
  isIntIn(v.rateMilli, 0, 20_000) &&
  isValidAmount(v.monthlyPayment) &&
  (v.bonus === null || isBonus(v.bonus)) &&
  isYen(v.extraMonthly) &&
  isYen(v.lumpSum) &&
  isNum(v.updatedAt) &&
  isDeleted(v.deletedAt)

const SECTIONS: readonly unknown[] = ['pay', 'tax', 'saving', 'other', 'work']
const isPayslipItem = (v: unknown) =>
  isObj(v) &&
  SECTIONS.includes(v.section) &&
  isStr(v.name) && v.name.length > 0 &&
  (v.section === 'work'
    ? (v.unit === 'time' ? isYen(v.value) : v.unit === 'day' && isNum(v.value) && v.value >= 0)
    : v.unit === undefined && Number.isSafeInteger(v.value))

export const isPayslip = (v: unknown): v is Payslip =>
  isObj(v) &&
  isStr(v.id) && v.id.length > 0 &&
  isOptStr(v.member) &&
  isIsoDate(v.payDate) &&
  isStr(v.month) && isIsoDate(`${v.month}-01`) &&
  (v.kind === 'salary' || v.kind === 'bonus') &&
  Array.isArray(v.items) && v.items.every(isPayslipItem) &&
  isYen(v.gross) && isYen(v.deductions) && isYen(v.net) &&
  isNullableStr(v.transactionId) &&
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
      inboxItems: pick(raw.inboxItems, isInboxItem),
      merchantRules: pick(raw.merchantRules, isMerchantRule),
      accounts: pick(raw.accounts, isAccount),
      balanceSnapshots: pick(raw.balanceSnapshots, isBalanceSnapshot),
      transfers: pick(raw.transfers, isTransfer),
      budgets: pick(raw.budgets, isBudget),
      cardBenefits: pick(raw.cardBenefits, isCardBenefit),
      savingGoals: pick(raw.savingGoals, isSavingGoal),
      loans: pick(raw.loans, isLoan),
      payslips: pick(raw.payslips, isPayslip),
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
