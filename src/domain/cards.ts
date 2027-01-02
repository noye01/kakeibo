import { addDays, addMonths, yearMonthOf } from './date'
import type { CardBenefit, CardSettings, IsoDate, RecurringRule, Transaction, Transfer, YearMonth } from './types'

export const DEFAULT_CARD: CardSettings = {
  closingDay: null,
  paymentDay: null,
  paymentMonthOffset: 1,
  annualFee: 0,
  feeMonth: 1,
  pointRateBp: 0,
  target: null,
  noticeSource: null,
}

/** 締め日や支払日の表示。31 は末日を表す */
export const formatDay = (day: number): string => (day === 31 ? '末日' : `${day} 日`)

export interface Period {
  from: IsoDate
  to: IsoDate
}

/** その月の day 日。なければ末日 */
const dayIn = (month: YearMonth, day: number): IsoDate => {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`
}

/** date を含む締め期間。締め日が未登録なら暦の月 */
export const closingPeriod = (closingDay: number | null, date: IsoDate): Period => {
  const day = closingDay ?? 31
  const month = yearMonthOf(date)
  const end = date <= dayIn(month, day) ? month : addMonths(month, 1)
  return { from: addDays(dayIn(addMonths(end, -1), day), 1), to: dayIn(end, day) }
}

/** 締め期間の支払日。土日祝日による繰り下げは反映しない */
export const paymentDate = (card: CardSettings, period: Period): IsoDate | null =>
  card.closingDay === null || card.paymentDay === null
    ? null
    : dayIn(addMonths(yearMonthOf(period.to), card.paymentMonthOffset), card.paymentDay)

/** 期間内の、カードからのチャージ。支出ではないが、引き落としの額に入る */
const charges = (accountId: string, period: Period, transfers: readonly Transfer[]): number =>
  transfers.reduce(
    (sum, t) => (t.fromAccountId === accountId && t.deletedAt === null && t.date >= period.from && t.date <= period.to ? sum + t.amount : sum),
    0,
  )

/** 期間内の決済額。返金 (カードに付いた収入) は差し引く */
export const cardSpend = (accountId: string, period: Period, txs: readonly Transaction[], transfers: readonly Transfer[] = []): number =>
  charges(accountId, period, transfers) +
  txs.reduce(
    (sum, t) =>
      t.accountId === accountId && t.deletedAt === null && t.date >= period.from && t.date <= period.to
        ? sum + (t.type === 'expense' ? t.amount : -t.amount)
        : sum,
    0,
  )

/** 年会費の対象期間。feeMonth の 1 日から 1 年間 */
export const feePeriod = (feeMonth: number, today: IsoDate): Period => {
  const start = `${today.slice(0, 4)}-${String(feeMonth).padStart(2, '0')}`
  const from = start <= yearMonthOf(today) ? start : addMonths(start, -12)
  return { from: `${from}-01`, to: addDays(`${addMonths(from, 12)}-01`, -1) }
}

export interface CardSummary {
  /** 今の締め期間 */
  period: Period
  spend: number
  /** 今の締め期間の支払日 */
  paysOn: IsoDate | null
  /** 次に来る支払い。締め済みで支払い前の期間があれば、その分 */
  nextPayment: { date: IsoDate; amount: number } | null
  /** 年会費の対象期間 */
  year: Period
  /** ポイントの見込み (円)。1 ポイントを 1 円とする */
  points: number
  /** 使った特典の合計 (円) */
  benefits: number
  /** 年会費の残り。0 以下は回収済み */
  feeRemaining: number
  target: { spent: number; remaining: number; ratio: number } | null
}

export const summarizeCard = (
  accountId: string,
  card: CardSettings,
  txs: readonly Transaction[],
  benefits: readonly CardBenefit[],
  today: IsoDate,
  transfers: readonly Transfer[] = [],
): CardSummary => {
  const period = closingPeriod(card.closingDay, today)
  const paysOn = paymentDate(card, period)
  let nextPayment: CardSummary['nextPayment'] = null
  for (let p = period, date = paysOn; date !== null && date >= today; ) {
    nextPayment = { date, amount: cardSpend(accountId, p, txs, transfers) }
    p = closingPeriod(card.closingDay, addDays(p.from, -1))
    date = paymentDate(card, p)
  }
  const year = feePeriod(card.feeMonth, today)
  const points = Math.floor((Math.max(0, cardSpend(accountId, year, txs)) * card.pointRateBp) / 10_000)
  const used = benefits
    .filter((b) => b.accountId === accountId && b.deletedAt === null && b.date >= year.from && b.date <= year.to)
    .reduce((sum, b) => sum + b.value, 0)
  const spent = card.target ? cardSpend(accountId, card.target, txs) : 0
  return {
    period,
    spend: cardSpend(accountId, period, txs, transfers),
    paysOn,
    nextPayment,
    year,
    points,
    benefits: used,
    feeRemaining: card.annualFee - used - points,
    target: card.target && { spent, remaining: card.target.amount - spent, ratio: Math.max(0, spent / card.target.amount) },
  }
}

/** 集計に必要な取引の、最も古い日付 */
export const cardHistoryStart = (cards: readonly CardSettings[], today: IsoDate): IsoDate =>
  cards.reduce(
    (min, c) => (c.target && c.target.from < min ? c.target.from : min),
    `${addMonths(yearMonthOf(today), -12)}-01`,
  )

/** カードで毎月払う、有効な定期取引 */
export const cardSubscriptions = (accountId: string, rules: readonly RecurringRule[]): RecurringRule[] =>
  rules.filter((r) => r.accountId === accountId && r.active && r.deletedAt === null && r.type === 'expense')
