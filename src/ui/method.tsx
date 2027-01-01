import { useMemo } from 'react'
import { isActive, isMethod, KIND_LABEL, methodSpend, orderMethods } from '../domain/accounts'
import { DEFAULT_CARD, summarizeCard } from '../domain/cards'
import { daysUntil, formatMonthDay, yearMonthOf } from '../domain/date'
import { formatAmount } from '../domain/money'
import type { Account, Transaction } from '../domain/types'
import { useAccounts, useData, useRecentTransactions } from './hooks'

const FACES = [
  'linear-gradient(135deg, #0c5a3e, #1f7d55 70%, #37804a)',
  'linear-gradient(135deg, #3a2c8f, #6f45bd 60%, #a04f86)',
  'linear-gradient(135deg, #12477f, #22699f 65%, #2e7c8f)',
  'linear-gradient(135deg, #8a2824, #b03f22 60%, #a65f1a)',
  'linear-gradient(135deg, #654806, #80600f 65%, #8f6c20)',
  'linear-gradient(135deg, #333a40, #56616a 65%, #66727a)',
]

/** 登録した順に色を割り当てる。終了や並べ替えで、ほかの色は変わらない */
export const useFaceColor = (): ((id: string) => string) => {
  const accounts = useAccounts()
  return useMemo(() => {
    const ids = accounts.filter(isMethod).map((a) => a.id)
    return (id) => FACES[Math.max(0, ids.indexOf(id)) % FACES.length]
  }, [accounts])
}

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

export const useMethodFigure = (): ((a: Account) => { label: string; amount: number; note: string }) => {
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
    if ((a.kind === 'emoney' || a.kind === 'cash') && balance) return { label: '残高', amount: balance.amount, note: KIND_LABEL[a.kind] }
    return { label: '今月の利用額', amount: used(), note: a.kind === 'debit' || a.kind === 'touch' ? (to ?? '結び付け先は未設定') : KIND_LABEL[a.kind] }
  }
}

interface FaceProps {
  account: Account
  onClick?: () => void
  style?: React.CSSProperties
  pressed?: boolean
}

/** カードの券面。番号は持たない */
export function Face({ account, onClick, style, pressed }: FaceProps) {
  const color = useFaceColor()
  const { label, amount, note } = useMethodFigure()(account)
  const body = (
    <>
      <span className="hd"><strong>{account.name}</strong><span className="chip" /></span>
      <span>
        <small>{label}</small>
        <span className="big n">{formatAmount(amount)}</span>
        <small className="one">{note}</small>
      </span>
    </>
  )
  const css = { background: color(account.id), ...style }
  return onClick ? <button type="button" className="face" style={css} aria-pressed={pressed} onClick={onClick}>{body}</button> : <div className="face" style={css}>{body}</div>
}

/** その取引に使ったもの。デビットや iD は、結び付け先ではなく使ったものを返す */
export const paidWith = (t: Transaction): string | undefined => t.viaAccountId ?? t.accountId
