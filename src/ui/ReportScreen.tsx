import { useMemo, useState } from 'react'
import { expenseChangeRatio, monthlyTrend, summarizeMonth } from '../domain/aggregate'
import { addMonths } from '../domain/date'
import { formatSignedYen, formatYen } from '../domain/money'
import type { MonthTotals } from '../domain/aggregate'
import { useAllCategories, useTransactionsBetween } from './hooks'
import { MonthNav } from './MonthNav'
import { ScreenHead } from './ScreenHead'

const pct = (r: number) => `${(r * 100).toFixed(1)}%`

export function ReportScreen({ initial, onBack }: { initial: string; onBack: () => void }) {
  const [month, setMonth] = useState(initial)
  const categories = useAllCategories()
  const from = addMonths(month, -11)
  const txs = useTransactionsBetween(`${from}-01`, `${month}-31`)

  const summary = useMemo(() => summarizeMonth(month, txs, categories), [month, txs, categories])
  const prev = useMemo(() => summarizeMonth(addMonths(month, -1), txs, categories), [month, txs, categories])
  const trend = useMemo(() => monthlyTrend(month, 12, txs), [month, txs])
  const change = expenseChangeRatio(summary.expense, prev.expense)
  const maxCat = summary.expenseByCategory[0]?.amount ?? 0

  return (
    <section>
      <ScreenHead title="レポート" onBack={onBack} />
      <MonthNav month={month} onChange={setMonth} />

      <dl className="summary">
        <div><dt>収入</dt><dd className="income">{formatYen(summary.income)}</dd></div>
        <div><dt>支出</dt><dd className="expense">{formatYen(summary.expense)}</dd></div>
        <div><dt>収支</dt><dd className={summary.balance < 0 ? 'expense' : 'income'}>{formatSignedYen(summary.balance)}</dd></div>
      </dl>
      <p className="compare">
        前月の支出 {formatYen(prev.expense)}
        {change !== null && (
          <span className={change > 0 ? 'expense' : 'income'}> ({change > 0 ? '+' : ''}{pct(change)})</span>
        )}
      </p>

      <h3 className="section-title">費目ごとの支出</h3>
      {summary.expenseByCategory.length === 0 && <p className="empty">支出はありません</p>}
      <ul className="cat-bars">
        {summary.expenseByCategory.map((c) => (
          <li key={c.categoryId}>
            <div className="cat-bar-label">
              <span>{c.name}</span>
              <span>{formatYen(c.amount)} <small>{pct(c.ratio)}</small></span>
            </div>
            <div className="cat-bar-track">
              <div className="cat-bar-fill" style={{ width: `${maxCat ? (c.amount / maxCat) * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>

      <h3 className="section-title">直近 12 か月の推移</h3>
      <TrendChart data={trend} selected={month} onSelect={setMonth} />
    </section>
  )
}

function TrendChart({ data, selected, onSelect }: { data: MonthTotals[]; selected: string; onSelect: (m: string) => void }) {
  const W = 360, H = 180, padL = 8, padB = 22, padT = 8
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense]))
  const slot = (W - padL * 2) / data.length
  const bw = Math.min(12, slot / 2 - 2)
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max)
  return (
    <figure className="trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="月別の収入と支出">
        <line x1={padL} x2={W - padL} y1={H - padB} y2={H - padB} className="axis" />
        {data.map((d, i) => {
          const cx = padL + slot * i + slot / 2
          const m = Number(d.month.slice(5))
          return (
            <g key={d.month} onClick={() => onSelect(d.month)} className={d.month === selected ? 'sel' : ''}>
              <rect x={cx - slot / 2} y={0} width={slot} height={H} className="hit" />
              <rect x={cx - bw - 1} y={y(d.income)} width={bw} height={H - padB - y(d.income)} className="bar income">
                <title>{`${d.month} 収入 ${formatYen(d.income)}`}</title>
              </rect>
              <rect x={cx + 1} y={y(d.expense)} width={bw} height={H - padB - y(d.expense)} className="bar expense">
                <title>{`${d.month} 支出 ${formatYen(d.expense)}`}</title>
              </rect>
              <text x={cx} y={H - 6} textAnchor="middle" className="tick">{m}月</text>
            </g>
          )
        })}
      </svg>
      <figcaption>
        <span className="legend income">収入</span>
        <span className="legend expense">支出</span>
        <span className="hint">棒をタップでその月へ</span>
      </figcaption>
    </figure>
  )
}
