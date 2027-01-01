import type { IsoDate, YearMonth } from './types'

const pad = (n: number) => String(n).padStart(2, '0')

export const toIsoDate = (d: Date): IsoDate =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const today = (): IsoDate => toIsoDate(new Date())

export const addDays = (date: IsoDate, delta: number): IsoDate => {
  const [y, m, d] = date.split('-').map(Number)
  return toIsoDate(new Date(y, m - 1, d + delta))
}

export const yearMonthOf = (date: IsoDate): YearMonth => date.slice(0, 7)

export const currentYearMonth = (): YearMonth => yearMonthOf(today())

export const addMonths = (ym: YearMonth, delta: number): YearMonth => {
  const [y, m] = ym.split('-').map(Number)
  const idx = y * 12 + (m - 1) + delta
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`
}

/** from から to まで (両端含む) の月一覧 */
export const monthRange = (from: YearMonth, to: YearMonth): YearMonth[] => {
  const out: YearMonth[] = []
  for (let ym = from; ym <= to; ym = addMonths(ym, 1)) out.push(ym)
  return out
}

export const isIsoDate = (s: unknown): s is IsoDate => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

export const formatYearMonth = (ym: YearMonth): string => {
  const [y, m] = ym.split('-').map(Number)
  return `${y}年${m}月`
}

export const formatMonthDay = (date: IsoDate): string => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`
