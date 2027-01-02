import { useState } from 'react'
import { isActive, isMethod } from '../domain/accounts'
import { isIsoDate } from '../domain/date'
import { formatYen, readYen } from '../domain/money'
import type { Transaction, TxType } from '../domain/types'
import { Chips, Form, NumberField, Select, TextField, yenText } from './fields'
import { useAccounts, useCategories } from './hooks'
import { paidWith } from './method'
import { repo } from './repo'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { act } from './toast'

/** 記録を直すか、消す */
export function TxSheet({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const [type, setType] = useState<TxType>(tx.type)
  const [amount, setAmount] = useState(yenText(tx.amount))
  const [date, setDate] = useState(tx.date)
  const [categoryId, setCategoryId] = useState(tx.categoryId)
  const [memo, setMemo] = useState(tx.memo)
  const [accountId, setAccountId] = useState(paidWith(tx) ?? '')
  const categories = useCategories().filter((c) => c.type === type && (!c.hidden || c.id === tx.categoryId))
  const methods = useAccounts().filter((a) => a.id === paidWith(tx) || (isActive(a) && (a.kind === 'bank' || (type === 'expense' && isMethod(a)))))
  const category = categories.some((c) => c.id === categoryId) ? categoryId : (categories[0]?.id ?? '')
  const value = readYen(amount)
  const error = !value ? '金額は 1 円以上の整数で入れてください。' : !isIsoDate(date) ? '日付を選んでください。' : null
  return (
    <Sheet label="記録を直す" onClose={onClose}>
      {(close) => (
        <Form
          title="記録を直す" error={error} action="保存する"
          onSave={() => {
            close()
            void act('記録を直しました', () =>
              repo.updateTransaction(tx.id, { type, amount: value!, date, categoryId: category, memo: memo.trim(), accountId: methods.some((a) => a.id === accountId) ? accountId : null }))
          }}
          more={
            <button type="button" className="ghost red" onClick={() => { close(); void act(`${formatYen(tx.amount)} の記録を消しました`, () => repo.deleteTransaction(tx.id)) }}>
              この記録を消す
            </button>
          }
        >
          <Segmented wide label="区分" value={type} options={[['expense', '支出'], ['income', '収入']]} onChange={setType} />
          <NumberField label="金額 (円)" value={amount} onChange={setAmount} />
          <Chips label="費目" options={categories.map((c) => [c.id, c.name] as const)} value={category} onPick={setCategoryId} />
          <Select label={type === 'expense' ? '支払い方法' : '入金先'} value={methods.some((a) => a.id === accountId) ? accountId : ''} onChange={setAccountId}>
            <option value="">指定なし</option>
            {methods.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
          <label className="lab">日付<input type="date" className="field pick" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <TextField label="メモ (なくても可)" value={memo} onChange={setMemo} max={200} />
        </Form>
      )}
    </Sheet>
  )
}
