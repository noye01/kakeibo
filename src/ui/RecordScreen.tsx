import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isActive } from '../domain/accounts'
import { addDays, daysUntil, formatDay, isIsoDate } from '../domain/date'
import { formatYen } from '../domain/money'
import { frequentInputs } from '../domain/suggest'
import type { TxType } from '../domain/types'
import { canReadPhoto } from '../ocr/client'
import { sharing } from '../sync/client'
import { Form } from './fields'
import { useAccounts, useCategories, useData, useRecentTransactions, useVisibleCategories } from './hooks'
import { categoryIcon, Icon } from './icons'
import { Plate, useMethods } from './method'
import { repo } from './repo'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { act } from './toast'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '消す'] as const
const MAX_DIGITS = 8
const MAX_FREQUENT = 4
const NO_METHOD = ''

/** 金額、費目、支払い方法を選んで記録する。途中でやめたら何も残さない */
export function RecordScreen({ onDone, onPayslip, onShot }: { onDone: () => void; onPayslip: () => void; onShot: (file: File) => void }) {
  const { today } = useData()
  const [type, setType] = useState<TxType>('expense')
  const [digits, setDigits] = useState('')
  const [date, setDate] = useState(today)
  const [picking, setPicking] = useState(false)
  const [categoryId, setCategoryId] = useState('')
  const [memo, setMemo] = useState('')
  const categories = useVisibleCategories(type)
  const category = categories.find((c) => c.id === categoryId) ?? categories[0]

  const methods = useMethods()
  const banks = useAccounts().filter((a) => a.kind === 'bank' && isActive(a))
  const choices = type === 'expense' ? [...methods, ...banks] : banks
  const last = useRecentTransactions().reduce<{ at: number; id: string } | null>((a, t) => {
    const id = t.viaAccountId ?? t.accountId
    return t.type === 'expense' && id && t.createdAt > (a?.at ?? 0) ? { at: t.createdAt, id } : a
  }, null)
  /** 前回使ったものを初期値にする。undefined は、まだ選んでいない */
  const [picked, setPicked] = useState<string>()
  const method = choices.find((a) => a.id === picked) ?? (picked === undefined && type === 'expense' ? (choices.find((a) => a.id === last?.id) ?? methods[0]) : undefined)

  const amount = Number(digits)
  const saved = useRef(false)
  const press = (key: string) => setDigits((d) => (key === '消す' ? d.slice(0, -1) : (d + key).replace(/^0+/, '').slice(0, MAX_DIGITS)))
  const save = () => {
    if (!amount || !category || saved.current) return
    saved.current = true
    const day = date === today ? '' : `${formatDay(date, today)}の`
    onDone()
    void act(`${day}${memo.trim() || category.name} ${formatYen(amount)} を記録しました`, () =>
      repo.addTransaction({ type, amount, date, categoryId: category.id, memo: memo.trim(), accountId: method?.id ?? null }))
  }

  // PC では、数字キーでも入力できる
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (picking || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('input, select')) return
    if (/^\d$/.test(e.key)) press(e.key)
    else if (e.key === 'Backspace') press('消す')
    else if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) save()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const ago = daysUntil(date, today)
  const other = ago === 0 || ago === 1 ? 'ほか' : `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`
  return (
    <section className="record">
      <h2 className="sr-only">記録</h2>
      <div className="hd">
        <Segmented label="区分" value={type} options={[['expense', '支出'], ['income', '収入']]} onChange={(t) => { setType(t); setPicked(undefined) }} />
        <Segmented
          label="日付" value={ago === 0 ? '0' : ago === 1 ? '1' : 'x'} options={[['0', '今日'], ['1', '昨日'], ['x', other]]}
          onChange={(v) => (v === 'x' ? setPicking(true) : setDate(addDays(today, -Number(v))))}
        />
      </div>
      <output className="amt-big n" aria-label="金額">{formatYen(amount)}</output>
      <input className="memo-in" aria-label="メモ" placeholder="メモ (なくても可)" maxLength={200} autoComplete="off" value={memo} onChange={(e) => setMemo(e.target.value)} />
      <Frequent
        onPick={(f) => {
          setType(f.type)
          setCategoryId(f.categoryId)
          setMemo(f.memo)
          setDigits(String(f.amount).slice(0, MAX_DIGITS))
        }}
      />
      {sharing && type === 'income' && <button type="button" className="ghost" onClick={onPayslip}>給与明細を入れる</button>}
      {canReadPhoto && type === 'expense' && (
        <label className="ghost file">
          PayPay の画面から入れる
          <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onShot(f) }} />
        </label>
      )}
      <div className="cats" role="group" aria-label="費目">
        {categories.map((c) => (
          <button key={c.id} type="button" aria-pressed={c === category} onClick={() => setCategoryId(c.id)}>
            <span className="dot"><Icon name={categoryIcon(c.id)} /></span>
            <span>{c.name}</span>
          </button>
        ))}
      </div>
      {choices.length > 0 && (
        <div className="pay" role="group" aria-label={type === 'expense' ? '支払い方法' : '入金先'}>
          {choices.map((a) => (
            <button key={a.id} type="button" aria-pressed={a === method} onClick={() => setPicked(a === method ? NO_METHOD : a.id)}>
              <Plate account={a} /><span>{a.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="keys">
        {KEYS.map((k) => <button key={k} type="button" className={k === '消す' ? 'del' : undefined} onClick={() => press(k)}>{k}</button>)}
      </div>
      <button type="button" className="go" disabled={!amount || !category} onClick={save}>記録する</button>
      {picking && <DateSheet date={date} today={today} onPick={setDate} onClose={() => setPicking(false)} />}
    </section>
  )
}

function DateSheet({ date, today, onPick, onClose }: { date: string; today: string; onPick: (d: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(date)
  const error = !isIsoDate(value) ? '日付を選んでください。' : value > today ? '今日より先の日付は選べません。' : null
  return (
    <Sheet label="日付を選ぶ" onClose={onClose}>
      {(close) => (
        <Form title="日付を選ぶ" error={error} action="この日にする" onSave={() => { onPick(value); close() }}>
          <label className="lab">使った日<input type="date" className="field pick" max={today} value={value} onChange={(e) => setValue(e.target.value)} /></label>
        </Form>
      )}
    </Sheet>
  )
}

/** よく使う入力。選んで「記録する」を押すだけで済むようにする */
function Frequent({ onPick }: { onPick: (f: ReturnType<typeof frequentInputs>[number]) => void }) {
  const names = new Map(useCategories().filter((c) => !c.hidden).map((c) => [c.id, c.name]))
  const list = frequentInputs(useRecentTransactions().filter((t) => names.has(t.categoryId)), MAX_FREQUENT)
  if (list.length === 0) return null
  return (
    <div className="quick" role="group" aria-label="よく使う入力">
      {list.map((f) => (
        <button key={JSON.stringify(f)} type="button" onClick={() => onPick(f)}>{f.memo || names.get(f.categoryId)} <span className="n">{formatYen(f.amount)}</span></button>
      ))}
    </div>
  )
}
