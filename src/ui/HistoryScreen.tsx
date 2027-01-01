import { useMemo, useState } from 'react'
import { filterTransactions } from '../domain/aggregate'
import { currentYearMonth, formatMonthDay } from '../domain/date'
import type { Transaction } from '../domain/types'
import { useCategories, useTransactionsBetween } from './hooks'
import { MonthNav } from './MonthNav'
import { ScreenHead } from './ScreenHead'
import { TxRow } from './TxRow'

export function HistoryScreen({ onBack, onEdit }: { onBack: () => void; onEdit: (t: Transaction) => void }) {
  const [month, setMonth] = useState(currentYearMonth())
  const [text, setText] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const categories = useCategories()
  const txs = useTransactionsBetween(`${month}-01`, `${month}-31`)
  const rows = useMemo(() => filterTransactions(txs, { text, categoryId }), [txs, text, categoryId])
  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>()
    for (const t of rows) m.set(t.date, [...(m.get(t.date) ?? []), t])
    return [...m]
  }, [rows])

  return (
    <section className="history">
      <ScreenHead title="履歴" onBack={onBack} />
      <MonthNav month={month} onChange={setMonth} />
      <div className="filters">
        <input type="search" className="field pick" placeholder="メモで検索" aria-label="メモで検索" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="field pick" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="カテゴリで絞り込み">
          <option value="">すべての費目</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {groups.length === 0 && <p className="empty">記録はありません</p>}
      {groups.map(([date, list]) => (
        <div key={date} className="tile day-group">
          <h3>{formatMonthDay(date)}</h3>
          {list.map((t) => <TxRow key={t.id} tx={t} date={false} onOpen={onEdit} />)}
        </div>
      ))}
    </section>
  )
}
