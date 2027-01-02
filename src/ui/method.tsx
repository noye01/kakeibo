import { useMemo } from 'react'
import { holdsBalance, isActive, isMethod, KIND_LABEL, methodSpend, orderMethods } from '../domain/accounts'
import { DEFAULT_CARD, summarizeCard } from '../domain/cards'
import { daysUntil, formatMonthDay, yearMonthOf } from '../domain/date'
import { formatAmount } from '../domain/money'
import type { Account, AccountKind, Transaction } from '../domain/types'
import { faceProps } from './faces'
import { useAccounts, useData, useRecentTransactions } from './hooks'
import { Icon, type IconName } from './icons'

/** 使っている支払い方法。固定したもの、最近使ったものの順 */
export const useMethods = (): Account[] => {
  const accounts = useAccounts()
  const txs = useRecentTransactions()
  return useMemo(() => orderMethods(accounts.filter((a) => isMethod(a) && isActive(a)), txs), [accounts, txs])
}

export interface Due {
  date: string
  amount: number
  days: number
}

/** 次の引き落とし。締め日か支払日が未登録のカードは null */
export const useDue = (): ((a: Account) => Due | null) => {
  const { txs, benefits, transfers, today } = useData()
  return useMemo(() => {
    const made = new Map<string, Due | null>()
    return (a) => {
      if (a.kind !== 'card') return null
      if (!made.has(a.id)) {
        const next = summarizeCard(a.id, a.card ?? DEFAULT_CARD, txs, benefits, today, transfers).nextPayment
        made.set(a.id, next && { ...next, amount: Math.max(0, next.amount), days: daysUntil(today, next.date) })
      }
      return made.get(a.id)!
    }
  }, [txs, benefits, transfers, today])
}

export const useMethodFigure = (): ((a: Account) => { label: string; /** 残高が分からなければ null */ amount: number | null; note: string }) => {
  const { accounts, balances, txs, today, benefits, transfers } = useData()
  const dueOf = useDue()
  return (a) => {
    const to = accounts.find((x) => x.id === a.linkedAccountId)?.name
    const month = `${yearMonthOf(today)}-01`
    const used = () => methodSpend(a.id, month, today, accounts, txs)
    if (a.kind === 'card') {
      const due = dueOf(a)
      const s = summarizeCard(a.id, a.card ?? DEFAULT_CARD, txs, benefits, today, transfers)
      return {
        label: a.card?.closingDay ? `${formatMonthDay(s.period.to)}締めの利用額` : '今月の利用額',
        amount: s.spend,
        note: due ? `${formatMonthDay(due.date)}に ${formatAmount(due.amount)}${to ? `、${to}` : ''}` : `引き落とし日は未設定${to ? `、${to}` : ''}`,
      }
    }
    const balance = balances.get(a.id)
    const spent = `今月の利用額 ${formatAmount(used())}`
    if (holdsBalance(a) && balance) return { label: '残高', amount: balance.amount, note: `${spent}、残高の確認は${formatMonthDay(balance.asOf)}` }
    if (a.kind === 'emoney' && holdsBalance(a)) return { label: '残高', amount: null, note: spent }
    return { label: '今月の利用額', amount: used(), note: a.kind === 'cash' ? '残高は未登録' : a.kind === 'emoney' ? `チャージ元は${to ?? '未設定'}` : (to ?? '結び付け先は未設定') }
  }
}

interface FaceProps {
  account: Account
  onClick?: () => void
  style?: React.CSSProperties
  pressed?: boolean
}

const PLATE_ICON: Partial<Record<AccountKind, IconName>> = { bank: 'bank', card: 'card', debit: 'card', emoney: 'wallet', touch: 'phone', cash: 'pay' }

/** 券面。実物の画像に文字を重ねない。画像がなければ、色と種類の絵で表す */
export const Plate = ({ account }: { account: Account }) => {
  const { style, kind } = faceProps(account)
  return <i className={`plate${kind}`} style={style} aria-hidden="true">{!account.photo && <Icon name={PLATE_ICON[account.kind] ?? 'wallet'} />}</i>
}

/** 券面と、その外に置く名前や金額。番号は持たない */
export function Face({ account, onClick, style, pressed }: FaceProps) {
  const { label, amount, note } = useMethodFigure()(account)
  const body = (
    <>
      <span className="cap">
        <span className="hd"><strong>{account.name}</strong><b className="n">{amount === null ? '未登録' : formatAmount(amount)}</b></span>
        <span className="hd"><small>{KIND_LABEL[account.kind]}</small><small>{label}</small></span>
      </span>
      <Plate account={account} />
      <small className="one">{note}</small>
    </>
  )
  return onClick ? <button type="button" className="face" style={style} aria-pressed={pressed} onClick={onClick}>{body}</button> : <div className="face" style={style}>{body}</div>
}

/** その取引に使ったもの。デビットや iD は、結び付け先ではなく使ったものを返す */
export const paidWith = (t: Transaction): string | undefined => t.viaAccountId ?? t.accountId
