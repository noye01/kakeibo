import { addMonths, daysInMonth, yearMonthOf } from '../domain/date'
import { readYen } from '../domain/money'
import { guessSection, guessUnit, isDeduction, previousPayslip, readWork, workText } from '../domain/payslip'
import { moneyText, type PayslipReading } from '../domain/payslipPhoto'
import type { IsoDate, Payslip, PayslipItem, PayslipKind, PayslipSection } from '../domain/types'
import { yenText } from './fields'

export interface DraftItem {
  key: number
  section: PayslipSection
  name: string
  text: string
  unit?: 'time' | 'day'
  /** 前回の値。横に出す */
  before?: string
  /** 写真から読んだだけで、まだ確かめていない */
  unsure?: boolean
}
export const TOTALS = [['gross', '総支給額'], ['deductions', '控除合計'], ['net', '差引支給額']] as const
export type TotalKey = (typeof TOTALS)[number][0]

/** 入力中の明細 */
export interface Draft {
  id?: string
  kind: PayslipKind
  payDate: IsoDate
  /** 支給日の月から見た、対象月のずれ */
  offset: number
  items: DraftItem[]
  totals: Record<TotalKey, string>
  before: Payslip | undefined
}

let count = 0
export const newKey = () => ++count

export const itemText = (i: PayslipItem): string => (i.section === 'work' ? workText(i.value, i.unit!) : yenText(i.value))
const offsetOf = (p: Payslip) => [-3, -2, -1, 0, 1].find((n) => addMonths(yearMonthOf(p.payDate), n) === p.month) ?? 0

/** 前回の項目と額を引き継ぐ。合計と勤怠は毎回変わるので空にし、前回の値を横に出す */
export const inherit = (list: readonly Payslip[], kind: PayslipKind, today: IsoDate): Draft => {
  const before = previousPayslip(list, kind, '9999-12-31')
  let payDate = today
  if (before && kind === 'salary') {
    const month = addMonths(yearMonthOf(before.payDate), 1)
    const day = Math.min(Number(before.payDate.slice(8)), daysInMonth(month))
    payDate = `${month}-${String(day).padStart(2, '0')}`
  }
  return {
    kind, payDate, offset: before ? offsetOf(before) : 0, before,
    items: (before?.items ?? []).map(({ value: _, ...i }, n) => {
      const text = itemText(before!.items[n])
      return { ...i, key: newKey(), before: text, text: i.section === 'work' ? '' : text }
    }),
    totals: { gross: '', deductions: '', net: '' },
  }
}

export const edit = (p: Payslip, list: readonly Payslip[]): Draft => ({
  id: p.id, kind: p.kind, payDate: p.payDate, offset: offsetOf(p), before: previousPayslip(list, p.kind, p.payDate, p.id),
  items: p.items.map((i) => ({ key: newKey(), section: i.section, name: i.name, text: itemText(i), ...(i.unit && { unit: i.unit }) })),
  totals: { gross: yenText(p.gross), deductions: yenText(p.deductions), net: yenText(p.net) },
})

/** 入力を読む。空欄は 0 とする。読めなければ null */
export const readItem = (i: DraftItem): number | null => (i.text.trim() === '' ? 0 : i.section === 'work' ? readWork(i.text, i.unit!) : readYen(i.text, true))

/** 1 文字までの読み違いを同じ名前とみなす */
const similar = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 3 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++
  return Math.max(a.length, b.length) - i - j <= 1
}
const plain = (name: string) => name.normalize('NFKC').replace(/\s/g, '')

/**
 * 写真から読んだ値を入力欄に入れる。保存はしない。
 * 勤怠は合計で確かめられないので、必ず「要確認」にする。新しく見つかった項目と写真で見つからなかった項目も、合計と一致するまでは「要確認」にする
 */
export const applyPhoto = (draft: Draft, read: PayslipReading, history: readonly Payslip[]): { draft: Draft; found: number } => {
  const left = [...read.items]
  const take = (test: (name: string) => boolean) => {
    const i = left.findIndex((x) => test(x.name))
    return i < 0 ? undefined : left.splice(i, 1)[0]
  }
  const money = (text: string) => { const n = readYen(moneyText(text), true); return n === null ? null : yenText(n) }
  const exact = draft.items.map((i) => take((n) => n === plain(i.name)))
  let found = 0
  const items = draft.items.map((i, k): DraftItem => {
    const hit = exact[k] ?? take((n) => similar(n, plain(i.name)))
    const text = hit && (i.section === 'work' ? (readWork(hit.text, i.unit!) === null ? null : hit.text) : money(hit.text))
    if (!text) return { ...i, unsure: true }
    found++
    return { ...i, text, unsure: i.section === 'work' }
  })
  const added = left.flatMap(({ name, text }): DraftItem[] => {
    const section = guessSection(name, history)
    const unit = section === 'work' ? guessUnit(name) : undefined
    const value = unit ? (readWork(text, unit) === null ? null : text) : money(text)
    return value === null ? [] : [{ key: newKey(), section, name, text: value, unsure: true, ...(unit && { unit }) }]
  })
  const totals = { ...draft.totals }
  for (const [k] of TOTALS) {
    const text = read[k] && money(read[k])
    if (!text || text.startsWith('-')) continue
    totals[k] = text
    found++
  }
  // 明細の合計と一致した側は、額を読み違えていないとみなす
  const all = [...items, ...added]
  const settled = (key: TotalKey, own: (i: DraftItem) => boolean) => {
    const rows = all.filter(own)
    return rows.length > 0 && read[key] !== null && rows.reduce((a, i) => a + (readItem(i) ?? NaN), 0) === readYen(totals[key])
  }
  const [pay, deductions] = [settled('gross', (i) => i.section === 'pay'), settled('deductions', (i) => isDeduction(i.section))]
  const sure = (i: DraftItem) => (i.section === 'pay' ? pay : isDeduction(i.section) && deductions)
  return { draft: { ...draft, items: all.map((i) => (sure(i) ? { ...i, unsure: false } : i)), totals }, found: found + added.length }
}
