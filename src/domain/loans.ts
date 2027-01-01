import { addMonths, yearMonthOf } from './date'
import type { IsoDate, Loan, YearMonth } from './types'

/** これより長くかかる条件は、計算しない (50 年) */
export const MAX_MONTHS = 600

export type LoanTerms = Pick<Loan, 'rateMilli' | 'monthlyPayment' | 'bonus'>

export interface Payoff {
  /** 支払いごとの残り。先頭は始まりの残り */
  points: number[]
  /** 完済までの月数 */
  months: number
  /** これから払う利息 */
  interest: number
  finishesIn: YearMonth
}

/** その月の利息。1 円未満は切り捨てる */
const interestOf = (balance: number, rateMilli: number) => Math.floor((balance * rateMilli) / 1_200_000)
const bonusIn = (terms: LoanTerms, month: YearMonth) => (terms.bonus?.months.includes(Number(month.slice(5))) ? terms.bonus.amount : 0)

/**
 * from の翌月から毎月払うときの完済までの概算。毎月の返済額は変えず、期間を短くする。
 * 手数料、金利の変更、税の控除は含まない。50 年以内に終わらなければ null
 */
export const payoff = (balance: number, from: YearMonth, terms: LoanTerms, extraMonthly = 0): Payoff | null => {
  let rest = Math.max(0, balance)
  let interest = 0
  let month = from
  const points = [rest]
  while (rest > 0) {
    if (points.length > MAX_MONTHS) return null
    month = addMonths(month, 1)
    const i = interestOf(rest, terms.rateMilli)
    interest += i
    rest = Math.max(0, rest + i - terms.monthlyPayment - bonusIn(terms, month) - extraMonthly)
    points.push(rest)
  }
  return { points, months: points.length - 1, interest, finishesIn: month }
}

/** 今の残りの見込み。登録した日の翌月から今月までの返済を差し引く */
export const balanceNow = (loan: Loan, today: IsoDate): number => {
  let rest = loan.balance
  const now = yearMonthOf(today)
  for (let m = addMonths(yearMonthOf(loan.balanceOn), 1); m <= now && rest > 0; m = addMonths(m, 1))
    rest = Math.max(0, rest + interestOf(rest, loan.rateMilli) - loan.monthlyPayment - bonusIn(loan, m))
  return rest
}

export interface LoanPlan {
  balance: number
  /** 今のまま返す場合 */
  base: Payoff
  /** 前倒しする場合 */
  plan: Payoff
  /** 早くなる月数 */
  monthsSaved: number
  interestSaved: number
}

export const planLoan = (loan: Loan, today: IsoDate): LoanPlan | null => {
  const balance = balanceNow(loan, today)
  const month = yearMonthOf(today)
  const base = payoff(balance, month, loan)
  const plan = payoff(balance - Math.min(balance, loan.lumpSum), month, loan, loan.extraMonthly)
  return base && plan && { balance, base, plan, monthsSaved: base.months - plan.months, interestSaved: base.interest - plan.interest }
}

/** 「2 年 3 か月」の形にする */
export const formatSpan = (months: number): string => {
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y > 0 && `${y} 年`, (m > 0 || y === 0) && `${m} か月`].filter(Boolean).join(' ')
}

/** 金利 (%) の入力を 0.001% 単位で読む。0〜20 の数でなければ null */
export const readRate = (input: string): number | null => {
  const text = input.normalize('NFKC').replace(/[%\s]/g, '')
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(text)) return null
  const milli = Math.round(Number(text) * 1000)
  return milli <= 20_000 ? milli : null
}
