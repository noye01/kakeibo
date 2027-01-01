import { formatDay } from '../domain/date'
import { formatYen } from '../domain/money'
import type { Transaction } from '../domain/types'
import { useAllCategories, useData } from './hooks'
import { Badge, categoryLook } from './icons'
import { paidWith } from './method'

/** 取引 1 件の行。押すと直せる */
export function TxRow({ tx, onOpen, date = true }: { tx: Transaction; onOpen: (t: Transaction) => void; date?: boolean }) {
  const { today, accounts } = useData()
  const categories = useAllCategories()
  const { icon, color } = categoryLook(tx.categoryId, categories)
  const category = categories.find((c) => c.id === tx.categoryId)?.name ?? '(未分類)'
  const method = accounts.find((a) => a.id === paidWith(tx))?.name
  const sub = [date && formatDay(tx.date, today), tx.memo && category, method, tx.createdBy].filter(Boolean).join('、')
  return (
    <button type="button" className="row" onClick={() => onOpen(tx)}>
      <Badge name={icon} color={color} />
      <span>
        <b>{tx.memo || category}</b>
        <small>{sub}{tx.unconfirmed && <em className="unconfirmed">未確認</em>}</small>
      </span>
      <b className={`n amt ${tx.type}`}>{tx.type === 'income' ? '+' : ''}{formatYen(tx.amount)}</b>
    </button>
  )
}
