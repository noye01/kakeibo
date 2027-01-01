import { useState } from 'react'
import { totalAssets } from '../domain/accounts'
import { budgetFor, budgetStatus, dailyExpenses } from '../domain/budget'
import { DEFAULT_CARD, summarizeCard } from '../domain/cards'
import { addDays, currentYearMonth, formatMonthDay as monthDay, today } from '../domain/date'
import { formatSignedYen, formatYen, parseAmount } from '../domain/money'
import type { Budget, SavingGoal, Transaction } from '../domain/types'
import {
  useAccounts, useBalances, useBudgets, useCardActivity, useCategoryNames, useGoals, useRecentTransactions, useTransactionsBetween, useUnassignedCardPayments,
} from './hooks'
import { Meter } from './Meter'
import { repo } from './repo'

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
const RECENT_COUNT = 5
const weekday = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAYS[new Date(y, m - 1, d).getDay()]
}

interface Props {
  /** 確認待ちの件数 */
  todo: number
  onOpenInbox: () => void
  onOpenSettings: () => void
  onOpenAccounts: () => void
  onOpenCard: (id: string) => void
  onOpenHistory: () => void
}

export function HomeScreen({ todo, onOpenInbox, onOpenSettings, onOpenAccounts, onOpenCard, onOpenHistory }: Props) {
  const month = currentYearMonth()
  const txs = useTransactionsBetween(`${month}-01`, `${month}-31`)
  const spent = txs.reduce((sum, t) => sum + (t.type === 'expense' && t.deletedAt === null ? t.amount : 0), 0)
  const budgets = useBudgets()
  return (
    <section>
      <div className="home-head">
        <h2>{Number(month.slice(5))}月</h2>
        <button type="button" className="icon-button" onClick={onOpenSettings} aria-label="設定">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" /></svg>
        </button>
      </div>
      {todo > 0 && <button type="button" className="todo-row" onClick={onOpenInbox}>確認待ち {todo} 件を確認する</button>}
      {budgets && <BudgetCard month={month} budgets={budgets} spent={spent} />}
      <WeekCard />
      <CardsCard onOpenAccounts={onOpenAccounts} onOpenCard={onOpenCard} />
      <GoalsCard />
      <RecentCard onOpenHistory={onOpenHistory} />
    </section>
  )
}

function BudgetCard({ month, budgets, spent }: { month: string; budgets: Budget[]; spent: number }) {
  const budget = budgetFor(month, budgets)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const empty = text.trim() === ''
  const amount = empty ? 0 : parseAmount(text)
  const open = () => {
    setText(budget ? String(budget) : '')
    setEditing(true)
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (amount === null) return
    await repo.saveBudget(month, amount)
    setEditing(false)
  }
  const s = budget === null ? null : budgetStatus(budget, spent, today())
  const diff = s ? spent - s.pace : 0
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>{s ? (s.remaining < 0 ? '今月の予算の超過' : '今月の予算の残り') : '今月の支出'}</h3>
        {!editing && <button type="button" onClick={open}>{budget === null ? '予算を決める' : '予算を変更'}</button>}
      </div>
      <p className={s && s.remaining < 0 ? 'figure expense' : 'figure'}>{formatYen(s ? Math.abs(s.remaining) : spent)}</p>
      {s && budget !== null && (
        <>
          <Meter label="予算の使用率" parts={[{ ratio: spent / budget, className: s.remaining < 0 ? 'over' : undefined }]} mark={s.elapsed} />
          <p className="pair-line">
            <span>支出 {formatYen(spent)} / 予算 {formatYen(budget)}</span>
            <span>{diff === 0 ? '日割りの目安と同じ' : `日割りの目安より ${formatYen(Math.abs(diff))} ${diff > 0 ? '多い' : '少ない'}`}</span>
          </p>
        </>
      )}
      {editing && (
        <form className="inline-form" onSubmit={save}>
          <label>
            1 か月の予算 (円)
            <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={amount === null} autoFocus />
          </label>
          <p className="note">今月から適用します。空欄で保存すると予算なしになります。</p>
          <div className="row-actions">
            <button type="submit" disabled={amount === null}>保存</button>
            <button type="button" onClick={() => setEditing(false)}>やめる</button>
          </div>
        </form>
      )}
    </div>
  )
}

function WeekCard() {
  const now = today()
  const days = dailyExpenses(now, 7, useTransactionsBetween(addDays(now, -6), now))
  const max = Math.max(1, ...days.map((d) => d.amount))
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>7 日間の支出</h3>
        <strong className="amt">{formatYen(days.reduce((sum, d) => sum + d.amount, 0))}</strong>
      </div>
      <ul className="week">
        {days.map((d) => (
          <li key={d.date} className={d.date === now ? 'now' : undefined} title={`${monthDay(d.date)} ${formatYen(d.amount)}`}>
            <span className="week-bar" aria-hidden="true"><span style={{ height: `${(d.amount / max) * 100}%` }} /></span>
            <span aria-hidden="true">{weekday(d.date)}</span>
            <span className="sr-only">{monthDay(d.date)} {formatYen(d.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function CardsCard({ onOpenAccounts, onOpenCard }: Pick<Props, 'onOpenAccounts' | 'onOpenCard'>) {
  const accounts = useAccounts()
  const balances = useBalances()
  const { txs, benefits } = useCardActivity()
  const unassigned = useUnassignedCardPayments()
  const cards = accounts.filter((a) => a.kind === 'card')
  const assets = totalAssets(accounts, balances)
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>カードと口座</h3>
        <button type="button" onClick={onOpenAccounts}>{accounts.length === 0 ? '登録する' : 'すべて見る'}</button>
      </div>
      {cards.length === 0 && <p className="note">カードを登録すると、決済額と支払日を表示します。</p>}
      <ul className="link-list">
        {cards.map((a) => {
          const s = summarizeCard(a.id, a.card ?? DEFAULT_CARD, txs, benefits, today())
          return (
            <li key={a.id}>
              <button type="button" onClick={() => onOpenCard(a.id)}>
                <span>
                  {a.name}
                  <small>{s.paysOn ? `${monthDay(s.period.to)} 締め、${monthDay(s.paysOn)} 支払い` : '締め日と支払日は未登録'}</small>
                </span>
                <span className="amt">{formatYen(Math.max(0, s.spend))}</span>
              </button>
            </li>
          )
        })}
        {balances.size > 0 && (
          <li>
            <button type="button" onClick={onOpenAccounts}>
              <span>資産の合計</span>
              <span className="amt">{assets < 0 ? formatSignedYen(assets) : formatYen(assets)}</span>
            </button>
          </li>
        )}
      </ul>
      {cards.length > 0 && unassigned > 0 && (
        <p className="note">どのカードか決まっていない今月の支払いが {unassigned} 件あります。カードの設定で「利用通知」を選ぶと反映します。</p>
      )}
    </div>
  )
}

function GoalsCard() {
  const goals = useGoals()
  const [editing, setEditing] = useState<SavingGoal | 'new' | null>(null)
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>貯金の目標</h3>
        {editing === null && <button type="button" onClick={() => setEditing('new')}>追加</button>}
      </div>
      {goals.length === 0 && editing === null && <p className="note">目標はまだありません</p>}
      {goals.map((g) =>
        editing !== 'new' && editing?.id === g.id ? null : (
          <div key={g.id} className="goal">
            <div className="tile-head">
              <strong>{g.name}</strong>
              <button type="button" onClick={() => setEditing(g)} aria-label={`${g.name}の目標を更新`}>更新</button>
            </div>
            <Meter label={`${g.name}の達成率`} parts={[{ ratio: g.currentAmount / g.targetAmount }]} />
            <p className="pair-line">
              <span>{formatYen(g.currentAmount)} / {formatYen(g.targetAmount)}</span>
              <span>{Math.floor((g.currentAmount / g.targetAmount) * 100)}%</span>
            </p>
          </div>
        ),
      )}
      {editing !== null && <GoalForm key={editing === 'new' ? 'new' : editing.id} goal={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
    </div>
  )
}

function GoalForm({ goal, onDone }: { goal: SavingGoal | null; onDone: () => void }) {
  const [name, setName] = useState(goal?.name ?? '')
  const [target, setTarget] = useState(goal ? String(goal.targetAmount) : '')
  const [current, setCurrent] = useState(goal ? String(goal.currentAmount) : '0')
  const targetAmount = parseAmount(target)
  const currentAmount = /^[0０]*$/.test(current.trim()) ? 0 : parseAmount(current)
  const valid = name.trim() !== '' && targetAmount !== null && currentAmount !== null
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    await repo.saveGoal({ id: goal?.id, name: name.trim(), targetAmount, currentAmount })
    onDone()
  }
  const remove = async () => {
    if (!goal || !window.confirm(`「${goal.name}」の目標を削除しますか?`)) return
    await repo.deleteGoal(goal.id)
    onDone()
  }
  return (
    <form className="inline-form" onSubmit={save}>
      <label>目標の名前<input value={name} onChange={(e) => setName(e.target.value)} placeholder="例: 旅行" maxLength={30} /></label>
      <label>目標額 (円)<input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
      <label>今の額 (円)<input inputMode="numeric" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <div className="row-actions">
        <button type="submit" disabled={!valid}>保存</button>
        <button type="button" onClick={onDone}>やめる</button>
        {goal && <button type="button" className="danger" onClick={remove}>削除</button>}
      </div>
    </form>
  )
}

function RecentCard({ onOpenHistory }: Pick<Props, 'onOpenHistory'>) {
  const names = useCategoryNames()
  const byNewest = (a: Transaction, b: Transaction) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt
  const list = useRecentTransactions().filter((t) => t.deletedAt === null).sort(byNewest).slice(0, RECENT_COUNT)
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>最近の記録</h3>
        <button type="button" onClick={onOpenHistory}>履歴を見る</button>
      </div>
      {list.length === 0 && <p className="note">記録はまだありません。下の「入力」から追加します。</p>}
      <ul className="recent">
        {list.map((t) => (
          <li key={t.id}>
            <span>{t.memo || names.get(t.categoryId) || '(未分類)'}<small>{monthDay(t.date)}</small></span>
            <span className={`amt ${t.type}`}>{t.type === 'income' ? '+' : '-'}{formatYen(t.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
