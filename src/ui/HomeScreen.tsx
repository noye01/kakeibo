import { useEffect, useMemo, useRef, useState } from 'react'
import { summarizeMonth } from '../domain/aggregate'
import { totalAssets } from '../domain/accounts'
import { budgetFor, budgetStatus, dailyExpenses } from '../domain/budget'
import { addMonths, daysInMonth, formatMonthDay, yearMonthOf } from '../domain/date'
import { formatAmount, formatYen, readYen } from '../domain/money'
import type { Account, Transaction } from '../domain/types'
import { Form, NumberField, yenText } from './fields'
import { reducedMotion, useGlass } from './glass'
import { useAllCategories, useData, useUnassignedCardPayments, useVisibleCategories } from './hooks'
import { categoryLook, Icon, REST_COLOR, type IconName } from './icons'
import { Face, useDue, useMethods } from './method'
import { repo } from './repo'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { act } from './toast'
import { TxRow } from './TxRow'

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00`).getDay()]
const RECENT_COUNT = 5
const SLICES = 5
const MONTHS = 6

interface Props {
  visible: boolean
  onOpenInbox: () => void
  onOpenSettings: () => void
  onOpenHistory: () => void
  onOpenReport: (month: string) => void
  onOpenMoney: (tab: 'asset' | 'goal') => void
  onOpenMethod: (a: Account) => void
  onEdit: (t: Transaction) => void
}

interface Slice {
  id: string
  name: string
  amount: number
  icon: IconName
  color: string
}

/** 支出の多い費目。入りきらない分は 1 つにまとめる */
const useSlices = (month: string): { slices: Slice[]; spent: number } => {
  const { txs } = useData()
  const categories = useAllCategories()
  const visible = useVisibleCategories('expense')
  return useMemo(() => {
    const s = summarizeMonth(month, txs, categories)
    const all = s.expenseByCategory.map((c) => ({ id: c.categoryId, name: c.name, amount: c.amount, ...categoryLook(c.categoryId, categories) }))
    if (all.length === 0)
      return { spent: 0, slices: visible.slice(0, SLICES).map((c) => ({ id: c.id, name: c.name, amount: 0, ...categoryLook(c.id, categories) })) }
    if (all.length <= SLICES) return { spent: s.expense, slices: all }
    const rest = all.slice(SLICES - 1).reduce((sum, c) => sum + c.amount, 0)
    return { spent: s.expense, slices: [...all.slice(0, SLICES - 1), { id: 'rest', name: 'ほか', amount: rest, icon: 'dots', color: REST_COLOR }] }
  }, [month, txs, categories, visible.map((c) => c.id).join()]) // eslint-disable-line
}

export function HomeScreen(props: Props) {
  const { today, budgets, txs, inbox } = useData()
  const current = yearMonthOf(today)
  const [month, setMonth] = useState(current)
  const [mode, setMode] = useState<'left' | 'used'>('left')
  const [sheet, setSheet] = useState<'months' | 'budget' | null>(null)
  const todo = inbox.pending.length + inbox.unconfirmed.length
  const past = month < current
  const budget = budgetFor(month, budgets)
  const recent = useMemo(
    () => [...txs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, RECENT_COUNT),
    [txs],
  )
  return (
    <section hidden={!props.visible}>
      <div className="hd top">
        <button type="button" className="mon" aria-label={`${Number(month.slice(5))}月、月を選ぶ`} onClick={() => setSheet('months')}>{Number(month.slice(5))}月<Icon name="down" /></button>
        <span className="hd">
          {budget !== null && <Segmented label="輪の表示" value={mode} options={[['left', '残り'], ['used', '使った額']]} onChange={setMode} />}
          <button type="button" className="icon-button" aria-label="設定" onClick={props.onOpenSettings}><Icon name="tune" /></button>
        </span>
      </div>
      {todo > 0 && <button type="button" className="todo-row" onClick={props.onOpenInbox}>確認待ち {todo} 件を確認する</button>}
      <Dial month={month} past={past} budget={budget} mode={budget === null ? 'used' : mode} visible={props.visible} onOpenReport={() => props.onOpenReport(month)} />
      {budget === null && !past && <button type="button" className="ghost" onClick={() => setSheet('budget')}>予算を決める</button>}
      {past ? (
        <button type="button" className="ghost" onClick={() => setMonth(current)}>今月に戻る</button>
      ) : (
        <>
          <Week />
          <Methods onOpenMethod={props.onOpenMethod} />
          <Totals onOpenMoney={props.onOpenMoney} />
          <div className="tile">
            <div className="hd"><h3>最近の記録</h3><button type="button" className="txt" onClick={props.onOpenHistory}>すべて見る</button></div>
            {recent.length === 0 && <p className="m">まだ記録がありません。下の + から追加します。</p>}
            {recent.map((t) => <TxRow key={t.id} tx={t} onOpen={props.onEdit} />)}
          </div>
        </>
      )}
      {sheet && (
        <Sheet label={sheet === 'months' ? '月を選ぶ' : '予算'} onClose={() => setSheet(null)}>
          {(close) =>
            sheet === 'months' ? <Months month={month} current={current} onPick={(m) => { setMonth(m); close() }} onBudget={() => setSheet('budget')} />
            : <BudgetForm budget={budgetFor(current, budgets)} month={current} close={close} />
          }
        </Sheet>
      )}
    </section>
  )
}

const ROLL_MS = 600
/** 数字を、前の値から新しい値へ数え上げる。画面を切り替えただけでは動かさない */
function Roll({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLElement>(null)
  const shown = useRef(value)
  useEffect(() => {
    const el = ref.current!
    const from = shown.current
    shown.current = value
    if (from === value || reducedMotion() || el.offsetParent === null) {
      el.textContent = formatYen(value)
      return
    }
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const k = Math.min(1, Math.max(0, (now - start) / ROLL_MS))
      el.textContent = formatYen(Math.round(from + (value - from) * (1 - (1 - k) ** 3)))
      if (k < 1) frame = requestAnimationFrame(step)
    })
    return () => {
      cancelAnimationFrame(frame)
      el.textContent = formatYen(value)
    }
  }, [value])
  return <b ref={ref} className={className} />
}

interface DialProps {
  month: string
  past: boolean
  budget: number | null
  mode: 'left' | 'used'
  visible: boolean
  onOpenReport: () => void
}

/** 費目で色分けした輪。費目を押すと、その額を中央に出す */
function Dial({ month, past, budget, mode, visible, onOpenReport }: DialProps) {
  const { today } = useData()
  const { slices, spent } = useSlices(month)
  const [picked, setPicked] = useState<string | null>(null)
  const pick = slices.find((s) => s.id === picked)
  const toggle = (id: string) => setPicked((p) => (p === id ? null : id))
  useEffect(() => setPicked(null), [month, mode])
  useEffect(() => {
    const root = document.documentElement.style
    if (pick) ['--g1', '--g2'].forEach((v) => root.setProperty(v, `color-mix(in srgb, ${pick.color} 50%, transparent)`))
    else ['--g1', '--g2'].forEach((v) => root.removeProperty(v))
  }, [pick])

  const over = budget !== null && spent > budget
  const left = Math.abs((budget ?? 0) - spent)
  const days = daysInMonth(month) - Number(today.slice(8)) + 1
  const value = pick ? pick.amount : mode === 'left' ? left : spent
  const label = pick ? pick.name
    : mode === 'left' ? (over ? '予算を超えた金額' : past ? '使わずに残した金額' : 'あと使える金額')
    : past ? `${Number(month.slice(5))}月に使った金額` : '今月使った金額'
  const sub = pick ? `支出の ${spent ? Math.round((pick.amount / spent) * 100) : 0}%`
    : budget === null ? '予算は未設定'
    : mode === 'used' ? `予算 ${formatYen(budget)} の ${Math.round((spent / budget) * 100)}%`
    : past || over ? `予算 ${formatYen(budget)}` : `1 日 ${formatYen(Math.floor(left / days))}、残り ${days} 日`
  const base = (mode === 'left' ? Math.max(budget ?? 0, spent) : spent) || 1
  let at = 0
  return (
    <>
      <div className={pick ? 'dial dim' : 'dial'}>
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <defs>
            <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff" stopOpacity=".75" /><stop offset=".4" stopColor="#fff" stopOpacity="0" /><stop offset=".8" stopColor="#fff" stopOpacity=".1" /><stop offset="1" stopColor="#fff" stopOpacity=".45" /></linearGradient>
          </defs>
          <g transform="rotate(-90 60 60)">
            <circle cx="60" cy="60" r="50" className="ring" />
            {slices.map((s, i) => {
              const w = (s.amount / base) * 100
              // 線の端が丸いため、見た目の長さが額と合うように両端を縮める
              const length = Math.max(0.01, w - 4.9)
              const offset = -(at + Math.min(w / 2, 2.45))
              at += w
              return (
                <circle
                  key={i} className={s === pick ? 'arc on' : 'arc'} cx="60" cy="60" r="50" pathLength={100} stroke={s.color} style={{ '--c': s.color, opacity: s.amount > 0 ? undefined : 0 }}
                  strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={offset} onClick={() => toggle(s.id)}
                />
              )
            })}
          </g>
          <circle cx="60" cy="60" r="54.3" fill="none" stroke="url(#rim)" strokeWidth="1.3" pointerEvents="none" />
        </svg>
        <button type="button" className="mid" onClick={onOpenReport} aria-label={`${label} ${formatYen(value)}、${sub}。レポートを開く`}>
          <span className="m">{label}</span>
          <Roll value={value} className={`n figure${value >= 1e7 ? ' s' : value >= 1e6 ? ' r' : ''}`} />
          <span className="m">{sub}</span>
        </button>
      </div>
      <div className="cats" role="group" aria-label="費目ごとの支出">
        {slices.map((s) => (
          <button key={s.id} type="button" aria-pressed={s === pick} onClick={() => toggle(s.id)}>
            <span className="dot" style={{ background: s.color }}><Icon name={s.icon} /></span>
            <span>{s.name}</span>
          </button>
        ))}
      </div>
      {budget !== null && !past && <Pace budget={budget} spent={spent} />}
      {budget !== null && !past && visible && <Pill left={left} over={over} />}
    </>
  )
}

function Pace({ budget, spent }: { budget: number; spent: number }) {
  const diff = spent - budgetStatus(budget, spent, useData().today).pace
  return <p className="m pace">{diff === 0 ? '日割りの目安と同じ' : `日割りの目安より ${formatYen(Math.abs(diff))} ${diff > 0 ? '多い' : '少ない'}`}</p>
}

const PILL_FROM = 300
/** 輪が画面の外に出たときだけ、残りを上に出す */
function Pill({ left, over }: { left: number; over: boolean }) {
  const glass = useGlass({ bezel: 14, power: 34 })
  const [show, setShow] = useState(false)
  useEffect(() => {
    const update = () => setShow(window.scrollY > PILL_FROM)
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])
  return (
    <div className={show ? 'pill show' : 'pill'} aria-hidden="true">
      <span ref={glass} className="glass" />
      <span>{over ? <><b className="n">{formatYen(left)}</b> 超過</> : <>あと <b className="n">{formatYen(left)}</b></>}</span>
    </div>
  )
}

function Week() {
  const { today, txs } = useData()
  const days = useMemo(() => dailyExpenses(today, 7, txs), [today, txs])
  const [picked, setPicked] = useState(today)
  const day = days.find((d) => d.date === picked) ?? days.at(-1)!
  const max = Math.max(1, ...days.map((d) => d.amount))
  return (
    <div className="tile">
      <div className="hd"><h3>7 日間の支出</h3><strong className="n">{weekday(day.date)}曜 {formatYen(day.amount)}</strong></div>
      <div className="week">
        {days.map((d) => (
          <button key={d.date} type="button" aria-pressed={d === day} aria-label={`${formatMonthDay(d.date)} ${formatYen(d.amount)}`} onClick={() => setPicked(d.date)}>
            <i style={{ '--h': `${(d.amount / max) * 100}%` }} />
            {weekday(d.date)}
          </button>
        ))}
      </div>
    </div>
  )
}

function Methods({ onOpenMethod }: Pick<Props, 'onOpenMethod'>) {
  const methods = useMethods()
  const dueOf = useDue()
  const unassigned = useUnassignedCardPayments()
  const [at, setAt] = useState(0)
  const next = methods
    .flatMap((a) => { const d = dueOf(a); return d && d.amount > 0 ? [{ ...d, name: a.name }] : [] })
    .sort((a, b) => a.date.localeCompare(b.date))[0]
  if (methods.length === 0) return null
  return (
    <>
      <div className="hd sec"><h3>支払い方法</h3>{methods.length > 1 && <span className="m">左右に送る</span>}</div>
      <div className="car" onScroll={(e) => setAt(Math.min(methods.length - 1, Math.round(e.currentTarget.scrollLeft / 288)))}>
        {methods.map((a) => <Face key={a.id} account={a} onClick={() => onOpenMethod(a)} />)}
      </div>
      {methods.length > 1 && <div className="dots" aria-hidden="true">{methods.map((a, i) => <i key={a.id} className={i === at ? 'on' : undefined} />)}</div>}
      {next && (
        <div className="tile count">
          <svg viewBox="0 0 40 40" aria-hidden="true"><g fill="none" strokeWidth="5" transform="rotate(-90 20 20)"><circle cx="20" cy="20" r="16" stroke="rgb(255 255 255/.14)" /><circle cx="20" cy="20" r="16" stroke="var(--accent)" strokeLinecap="round" pathLength={100} strokeDasharray={`${Math.max(0.01, ((31 - Math.min(31, next.days)) / 31) * 100)} 100`} /></g></svg>
          <span><span className="m">次の引き落とし{next.days === 0 ? '、今日' : `、あと ${next.days} 日`}</span><b>{formatMonthDay(next.date)}、{next.name}</b></span>
          <b className="n">{formatYen(next.amount)}</b>
        </div>
      )}
      {unassigned > 0 && <p className="m">どのカードか決まっていない今月の支払いが {unassigned} 件あります。カードの設定で「利用通知」を選ぶと反映します。</p>}
    </>
  )
}

function Totals({ onOpenMoney }: Pick<Props, 'onOpenMoney'>) {
  const { accounts, balances, goals } = useData()
  const total = formatAmount(totalAssets(accounts, balances))
  return (
    <div className="two">
      <button type="button" className="tile" onClick={() => onOpenMoney('asset')}><span className="m">資産の合計</span><b className={total.length > 10 ? 'n s' : 'n'}>{balances.size > 0 ? total : '未登録'}</b></button>
      <button type="button" className="tile" onClick={() => onOpenMoney('goal')}><span className="m">貯金の目標</span><b>{goals.length} 件</b></button>
    </div>
  )
}

function Months({ month, current, onPick, onBudget }: { month: string; current: string; onPick: (m: string) => void; onBudget: () => void }) {
  const { txs, budgets } = useData()
  const budget = budgetFor(current, budgets)
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(current, i - MONTHS + 1)).map((m) => ({
    month: m,
    spent: txs.reduce((sum, t) => sum + (t.type === 'expense' && yearMonthOf(t.date) === m ? t.amount : 0), 0),
  }))
  const max = Math.max(1, budget ?? 0, ...months.map((m) => m.spent))
  return (
    <>
      <h2>月ごとの支出</h2>
      <div className="six">
        {months.map((m) => (
          <button key={m.month} type="button" aria-pressed={m.month === month} aria-label={`${Number(m.month.slice(5))}月 ${formatYen(m.spent)}`} onClick={() => onPick(m.month)}>
            <i style={{ '--h': `${(m.spent / max) * 100}%` }} />
            {Number(m.month.slice(5))}月
          </button>
        ))}
      </div>
      <div className="kv"><span>今月の予算</span><b className="n">{budget === null ? '未設定' : formatYen(budget)}</b></div>
      <button type="button" className="ghost" onClick={onBudget}>{budget === null ? '予算を決める' : '予算を変更'}</button>
    </>
  )
}

function BudgetForm({ budget, month, close }: { budget: number | null; month: string; close: () => void }) {
  const [text, setText] = useState(yenText(budget))
  const amount = text.trim() === '' ? 0 : readYen(text)
  return (
    <Form
      title="1 か月の予算" action="保存する" error={amount === null ? '金額を 0 以上の整数で入れてください。' : null}
      onSave={() => { close(); void act(amount ? `予算を ${formatYen(amount)} にしました` : '予算をなしにしました', () => repo.saveBudget(month, amount!)) }}
    >
      <NumberField label="1 か月の予算 (円)" value={text} onChange={setText} />
      <p className="m">今月から適用します。空欄か 0 で保存すると、予算なしになります。</p>
    </Form>
  )
}
