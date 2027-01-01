import { useRef, useState } from 'react'
import { isIsoDate, today } from '../domain/date'
import { formatYen, parseAmount } from '../domain/money'
import { frequentInputs, type FrequentInput } from '../domain/suggest'
import type { Transaction, TxType } from '../domain/types'
import { useAccounts, useCategories, useRecentTransactions, useVisibleCategories } from './hooks'
import { repo } from './repo'

interface Props {
  /** 指定時は編集モード */
  editing?: Transaction
  onDone?: () => void
}

export function TxForm({ editing, onDone }: Props) {
  const [type, setType] = useState<TxType>(editing?.type ?? 'expense')
  const [amountText, setAmountText] = useState(editing ? String(editing.amount) : '')
  const [date, setDate] = useState(editing?.date ?? today())
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '')
  const [memo, setMemo] = useState(editing?.memo ?? '')
  const [accountId, setAccountId] = useState(editing?.accountId ?? '')
  const [flash, setFlash] = useState('')
  const amountRef = useRef<HTMLInputElement>(null)
  const categories = useVisibleCategories(type)
  // 銀行などの口座は明細の取り込みで決まる。手で選べるのはカードだけにし、決まっている口座は表示を保つ
  const payable = useAccounts().filter((a) => a.kind === 'card' || a.id === editing?.accountId)
  const showAccount = payable.length > 0 && type === 'expense'

  // 選択中カテゴリが区分に合わない場合は先頭を採用 (編集中の非表示カテゴリは維持)
  const effectiveCat =
    categories.some((c) => c.id === categoryId) || (editing?.categoryId === categoryId && editing.type === type)
      ? categoryId
      : (categories[0]?.id ?? '')

  const amount = parseAmount(amountText)
  const valid = amount !== null && isIsoDate(date) && effectiveCat !== ''

  const fill = (f: FrequentInput) => {
    setType(f.type)
    setCategoryId(f.categoryId)
    setMemo(f.memo)
    setAmountText(String(f.amount))
    setFlash('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    const input = { type, amount, date, categoryId: effectiveCat, memo: memo.trim(), ...(showAccount && { accountId: payable.some((a) => a.id === accountId) ? accountId : null }) }
    if (editing) {
      await repo.updateTransaction(editing.id, input)
      onDone?.()
      return
    }
    await repo.addTransaction(input)
    setFlash(`${type === 'income' ? '収入' : '支出'} ${formatYen(amount)} を登録しました`)
    setAmountText('')
    setMemo('')
    amountRef.current?.focus()
    onDone?.()
  }

  const remove = async () => {
    if (!editing || !window.confirm('この取引を削除しますか?')) return
    await repo.deleteTransaction(editing.id)
    onDone?.()
  }

  return (
    <form className="tx-form" onSubmit={submit}>
      {!editing && <FrequentInputs onPick={fill} />}
      <div className="segmented" role="radiogroup" aria-label="区分">
        {(['expense', 'income'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            className={type === t ? `on ${t}` : ''}
            onClick={() => setType(t)}
          >
            {t === 'expense' ? '支出' : '収入'}
          </button>
        ))}
      </div>

      <label className="amount">
        <span>金額</span>
        <input
          ref={amountRef}
          inputMode="numeric"
          enterKeyHint="done"
          autoComplete="off"
          placeholder="0"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          aria-invalid={amountText !== '' && amount === null}
        />
        <span className="yen">円</span>
      </label>

      <fieldset className="chips">
        <legend>カテゴリ</legend>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            className={c.id === effectiveCat ? 'chip on' : 'chip'}
            aria-pressed={c.id === effectiveCat}
            onClick={() => setCategoryId(c.id)}
          >
            {c.name}
          </button>
        ))}
      </fieldset>

      {showAccount && (
        <label>
          <span>支払いに使ったカード</span>
          <select value={payable.some((a) => a.id === accountId) ? accountId : ''} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">指定なし</option>
            {payable.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}

      <label>
        <span>日付</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>

      <label>
        <span>メモ</span>
        <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="任意" maxLength={200} />
      </label>

      <button type="submit" className="primary" disabled={!valid}>
        {editing ? '更新' : '登録'}
      </button>
      {editing && (
        <div className="row-actions">
          <button type="button" onClick={onDone}>キャンセル</button>
          <button type="button" className="danger" onClick={remove}>削除</button>
        </div>
      )}
      <p className="flash" role="status">{flash}</p>
    </form>
  )
}

const MAX_FREQUENT = 4

/** よく使う入力。選んで「登録」を押すだけで済むようにする */
function FrequentInputs({ onPick }: { onPick: (f: FrequentInput) => void }) {
  const names = new Map(useCategories().filter((c) => !c.hidden).map((c) => [c.id, c.name]))
  const usable = useRecentTransactions().filter((t) => names.has(t.categoryId))
  const list = frequentInputs(usable, MAX_FREQUENT)
  if (list.length === 0) return null
  return (
    <fieldset className="chips">
      <legend>よく使う入力</legend>
      {list.map((f) => (
        <button key={JSON.stringify(f)} type="button" className="chip" onClick={() => onPick(f)}>
          {f.memo || names.get(f.categoryId)} {formatYen(f.amount)}
        </button>
      ))}
    </fieldset>
  )
}
