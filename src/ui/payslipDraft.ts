import { addMonths, daysInMonth, yearMonthOf } from '../domain/date'
import { readYen } from '../domain/money'
import { previousPayslip, readWork, workText } from '../domain/payslip'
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
