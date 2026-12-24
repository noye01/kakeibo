import { useMemo, useState } from 'react'
import { filterTransactions } from '../domain/aggregate'
import { currentYearMonth } from '../domain/date'
import { formatYen } from '../domain/money'
import type { Transaction } from '../domain/types'
import { useCategories, useCategoryNames, useTransactionsBetween } from './hooks'
import { MonthNav } from './MonthNav'
import { TxForm } from './TxForm'

export function HistoryScreen() {
  const [month, setMonth] = useState(currentYearMonth())
  const [text, setText] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [editing, setEditing] = useState<Transaction | null>(null)
  const categories = useCategories()
  const txs = useTransactionsBetween(`${month}-01`, `${month}-31`)
  const names = useCategoryNames()
  const rows = useMemo(() => filterTransactions(txs, { text, categoryId }), [txs, text, categoryId])

  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>()
    for (const t of rows) m.set(t.date, [...(m.get(t.date) ?? []), t])
    return [...m.entries()]
  }, [rows])

  if (editing)
    return (
      <section>
        <h2 className="screen-title">取引を編集</h2>
        <TxForm key={editing.id} editing={editing} onDone={() => setEditing(null)} />
      </section>
    )

  return (
    <section>
      <MonthNav month={month} onChange={setMonth} />
      <div className="filters">
        <input type="search" placeholder="メモで検索" value={text} onChange={(e) => setText(e.target.value)} />
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="カテゴリで絞り込み">
          <option value="">すべてのカテゴリ</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      {groups.length === 0 && <p className="empty">取引はありません</p>}
      {groups.map(([date, list]) => (
        <div key={date} className="day-group">
          <h3>{Number(date.slice(5, 7))}/{Number(date.slice(8))}</h3>
          <ul className="tx-list">
            {list.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setEditing(t)}>
                  <span className="cat">{names.get(t.categoryId) ?? '(未分類)'}{t.unconfirmed && <small className="unconfirmed">未確認</small>}</span>
                  <span className="memo">{t.createdBy && <small className="by">{t.createdBy}</small>}{t.memo}</span>
                  <span className={`amt ${t.type}`}>
                    {t.type === 'income' ? '+' : '-'}{formatYen(t.amount)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
