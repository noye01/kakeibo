import { addMonths, yearMonthOf } from './date'
import { daysBetween, MERGE_WINDOW_DAYS } from './merchant'
import { isRecurringId, recurringId } from './recurring'
import type { IsoDate, Payslip, PayslipItem, PayslipKind, PayslipSection, RecurringRule, Transaction } from './types'

export const SECTIONS: ReadonlyArray<readonly [PayslipSection, string]> = [
  ['pay', '支給'], ['tax', '控除 (税と社会保険)'], ['saving', '控除 (積み立て)'], ['other', '控除 (その他)'], ['work', '勤怠'],
]
export const KIND_NAME: Record<PayslipKind, string> = { salary: '給与', bonus: '賞与' }
export const SALARY_CATEGORY = 'cat-salary'

const SOCIAL = /健康保険|介護保険|厚生年金|雇用保険|社会保険/
const INCOME_TAX = /所得税/
const RESIDENT_TAX = /住民税/
const SAVING = /持株|持ち株|財形|積立|積み立て|確定拠出/
const TIME = /時間|残業|深夜|遅刻|早退/
const WORK = /日数|時間|欠勤|有給|有休|遅刻|早退/
const DEDUCTION = /控除|組合費|会費|家賃|社宅|食事代|返済|保険料/
const PAY = /手当|基本給|賞与|給$|割増|支給/
const OVERTIME = /残業|時間外/

/** 名前から区分を推定する。前の明細にある名前は、その区分を使う */
export const guessSection = (name: string, history: readonly Payslip[] = []): PayslipSection => {
  for (const p of [...history].sort(newestFirst)) {
    const same = p.items.find((i) => i.name === name)
    if (same) return same.section
  }
  if (SAVING.test(name)) return 'saving'
  if (/欠勤|遅刻|早退/.test(name) && /控除/.test(name)) return 'other'
  if (SOCIAL.test(name) || INCOME_TAX.test(name) || RESIDENT_TAX.test(name)) return 'tax'
  if (PAY.test(name)) return 'pay'
  if (WORK.test(name)) return 'work'
  return DEDUCTION.test(name) ? 'other' : 'pay'
}
export const guessUnit = (name: string): 'time' | 'day' => (TIME.test(name) && !/日数/.test(name) ? 'time' : 'day')

const MAX_MINUTES = 60 * 1000
/** 12:30、12.5、12時間30分 を分にする。読めなければ null */
const readTime = (text: string): number | null => {
  const m = /^(\d{1,3})(?::|時間)([0-5]?\d)分?$/.exec(text)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  const d = /^(\d{1,3}(?:\.\d{1,2})?)(?:時間)?$/.exec(text)
  return d ? Math.round(Number(d[1]) * 60) : null
}
export const readWork = (input: string, unit: 'time' | 'day'): number | null => {
  const text = input.normalize('NFKC').replace(/\s/g, '')
  if (unit === 'time') {
    const n = readTime(text)
    return n !== null && n <= MAX_MINUTES ? n : null
  }
  const d = /^(\d{1,3}(?:\.\d{1,2})?)日?$/.exec(text)
  return d ? Number(d[1]) : null
}
/** 入力欄に入れる形 */
export const workText = (value: number, unit: 'time' | 'day'): string =>
  unit === 'time' ? `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}` : String(value)
export const formatWork = (value: number, unit: 'time' | 'day'): string => (unit === 'time' ? `${workText(value, unit)}` : `${value}日`)

const sum = (items: readonly PayslipItem[], f: (i: PayslipItem) => boolean) => items.reduce((a, i) => a + (f(i) ? i.value : 0), 0)
export const isDeduction = (s: PayslipSection) => s === 'tax' || s === 'saving' || s === 'other'

type Amounts = Pick<Payslip, 'items' | 'gross' | 'deductions' | 'net'>
export interface Check {
  label: string
  /** 内訳から計算した額 */
  calculated: number
  written: number
}
/** 合わない合計。空なら、すべて合っている */
export const mismatches = (p: Amounts): Check[] =>
  [
    { label: '総支給額', calculated: sum(p.items, (i) => i.section === 'pay'), written: p.gross },
    { label: '控除合計', calculated: sum(p.items, (i) => isDeduction(i.section)), written: p.deductions },
    { label: '差引支給額', calculated: p.gross - p.deductions, written: p.net },
  ].filter((c) => c.calculated !== c.written)

export const newestFirst = (a: Payslip, b: Payslip) => b.payDate.localeCompare(a.payDate) || b.updatedAt - a.updatedAt

/** 同じ種類の、1 つ前の明細 */
export const previousPayslip = (list: readonly Payslip[], kind: PayslipKind, before: IsoDate, except?: string): Payslip | undefined =>
  list.filter((p) => p.kind === kind && p.payDate < before && p.id !== except).sort(newestFirst)[0]

export interface ItemChange extends PayslipItem {
  /** 前の明細の値。なければ null */
  before: number | null
}
/** 前の明細と比べる。今回なくなった項目は 0 として含める */
export const compareItems = (items: readonly PayslipItem[], prev: readonly PayslipItem[] | undefined): ItemChange[] => {
  const key = (i: PayslipItem) => `${i.section}/${i.name}`
  const old = new Map((prev ?? []).map((i) => [key(i), i.value]))
  const now = new Set(items.map(key))
  return [
    ...items.map((i) => ({ ...i, before: old.get(key(i)) ?? null })),
    ...(prev ?? []).filter((i) => !now.has(key(i)) && i.value !== 0).map((i) => ({ ...i, value: 0, before: i.value })),
  ]
}

/** 残業の合計 (分)。「合計」の行があれば、それだけを使う */
export const overtime = (items: readonly PayslipItem[]): number => {
  const rows = items.filter((i) => i.section === 'work' && i.unit === 'time' && OVERTIME.test(i.name))
  const total = rows.find((i) => /合計|総/.test(i.name))
  return total ? total.value : rows.reduce((a, i) => a + i.value, 0)
}

export interface PayslipMonth {
  month: string
  gross: number
  net: number
  overtime: number
}
/** 給与の支払月ごとの合計。賞与を足すと毎月の差が読めなくなるので含めない。明細のある月だけを、古い順に最大 n 件返す */
export const payslipTrend = (list: readonly Payslip[], n: number): PayslipMonth[] => {
  const map = new Map<string, PayslipMonth>()
  for (const p of list.filter((p) => p.kind === 'salary')) {
    const month = yearMonthOf(p.payDate)
    const m = map.get(month) ?? { month, gross: 0, net: 0, overtime: 0 }
    map.set(month, { month, gross: m.gross + p.gross, net: m.net + p.net, overtime: m.overtime + overtime(p.items) })
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-n)
}

export interface PayslipYear {
  year: string
  count: number
  gross: number
  net: number
  social: number
  incomeTax: number
  residentTax: number
}
/** 支払日の年 (1 月〜12 月) ごとの合計。新しい順 */
export const payslipYears = (list: readonly Payslip[]): PayslipYear[] => {
  const tax = (p: Payslip, re: RegExp) => sum(p.items, (i) => i.section === 'tax' && re.test(i.name))
  return [...new Set(list.map((p) => p.payDate.slice(0, 4)))].sort().reverse().map((year) => {
    const own = list.filter((p) => p.payDate.startsWith(year))
    const total = (f: (p: Payslip) => number) => own.reduce((a, p) => a + f(p), 0)
    return {
      year, count: own.length, gross: total((p) => p.gross), net: total((p) => p.net),
      social: total((p) => tax(p, SOCIAL)), incomeTax: total((p) => tax(p, INCOME_TAX)), residentTax: total((p) => tax(p, RESIDENT_TAX)),
    }
  })
}

export interface IncomeCandidate {
  /** 取引の ID。まだ登録されていない定期取引は、登録されるときの ID */
  id: string
  date: IsoDate
  amount: number
  memo: string
  /** 定期取引の、これから登録される分 */
  upcoming: boolean
}
/**
 * この明細の収入として、すでに登録されているか、これから定期取引で登録されるもの。
 * 額が同じものと、額の違う給与の定期取引を返す。別の明細と結び付いたものは除く
 */
export const incomeCandidates = (
  p: Pick<Payslip, 'payDate' | 'kind' | 'net'> & { id?: string },
  txs: readonly Transaction[], rules: readonly RecurringRule[], payslips: readonly Payslip[],
): IncomeCandidate[] => {
  const used = new Set(payslips.filter((o) => o.id !== p.id && o.deletedAt === null).map((o) => o.transactionId))
  const near = (date: IsoDate) => daysBetween(date, p.payDate) <= MERGE_WINDOW_DAYS
  const planned = (categoryId: string) => p.kind === 'salary' && categoryId === SALARY_CATEGORY
  const found = txs
    .filter((t) => t.deletedAt === null && t.type === 'income' && near(t.date) && !used.has(t.id) && (t.amount === p.net || (isRecurringId(t.id) && planned(t.categoryId))))
    .map((t) => ({ id: t.id, date: t.date, amount: t.amount, memo: t.memo, upcoming: false }))
  const known = new Set(txs.map((t) => t.id))
  const upcoming = rules
    .filter((r) => r.active && r.deletedAt === null && r.type === 'income' && planned(r.categoryId))
    .flatMap((r) => [-1, 0, 1].map((d) => addMonths(yearMonthOf(p.payDate), d)).flatMap((month) => {
      const date = `${month}-${String(r.dayOfMonth).padStart(2, '0')}`
      const id = recurringId(r.id, month)
      const pending = r.lastGenerated === null || month > r.lastGenerated
      return near(date) && pending && !known.has(id) && !used.has(id) ? [{ id, date, amount: r.amount, memo: r.memo, upcoming: true }] : []
    }))
  return [...found, ...upcoming].sort((a, b) => Number(b.amount === p.net) - Number(a.amount === p.net) || daysBetween(a.date, p.payDate) - daysBetween(b.date, p.payDate))
}
