import { useState } from 'react'
import { isActive, isMethod } from '../domain/accounts'
import { formatYen, parseAmount } from '../domain/money'
import type { InboxItem, InboxSource, Transaction, TxType } from '../domain/types'
import { useAccounts, useCategories } from './hooks'
import { paidWith } from './method'
import { repo } from './repo'

const SOURCE_LABEL: Record<InboxSource, string> = {
  'paypay-notice': 'PayPay',
  'smbc-vpass-notice': '三井住友カード',
  'smbc-bank-notice': '三井住友銀行アプリ',
  'smbc-debit-mail': '三井住友カードのメール',
  'suica-notice': 'モバイル Suica',
  csv: '明細 CSV',
}

const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`

function CategorySelect({ type, value, onChange }: { type: TxType; value: string; onChange: (id: string) => void }) {
  const options = useCategories().filter((c) => c.type === type && (!c.hidden || c.id === value))
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="カテゴリ">
      {options.map((c) => (
        <option key={c.id} value={c.id}>{c.name}</option>
      ))}
    </select>
  )
}

function UnconfirmedRow({ tx, cardless }: { tx: Transaction; cardless: boolean }) {
  const { date, type, amount, memo } = tx
  // 選んだ後も、確認するまでは選び直せるようにする
  const [asking] = useState(cardless)
  const methods = useAccounts().filter((a) => isActive(a) && (a.kind === 'bank' || isMethod(a)))
  return (
    <li>
      <div className="inbox-head">
        <span className="note">{shortDate(date)}</span>
        <span className="memo">{memo || '(店名なし)'}</span>
        <span className="amt">{formatYen(amount)}</span>
      </div>
      {asking && type === 'expense' && (
        <div className="inbox-actions">
          <select value={paidWith(tx) ?? ''} onChange={(e) => repo.reviewTransaction(tx.id, { accountId: e.target.value })} aria-label="支払い方法">
            <option value="" disabled>支払い方法を選ぶ</option>
            {methods.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      )}
      <div className="inbox-actions">
        <CategorySelect
          type={type}
          value={tx.categoryId}
          onChange={(categoryId) => asking ? repo.reviewTransaction(tx.id, { categoryId }) : repo.updateTransaction(tx.id, { date, type, amount, memo, categoryId })}
        />
        <button type="button" onClick={() => repo.confirmTransactions([tx.id])}>OK</button>
      </div>
    </li>
  )
}

function PendingRow({ item }: { item: InboxItem }) {
  const [amountText, setAmountText] = useState(item.amount === null ? '' : String(item.amount))
  const [categoryId, setCategoryId] = useState(item.suggestedCategoryId)
  const amount = parseAmount(amountText)
  return (
    <li>
      <div className="inbox-head">
        <span className="note">{shortDate(item.date)}</span>
        <span className="memo">{item.type === 'income' && '入金: '}{item.merchant || SOURCE_LABEL[item.source]}</span>
        <input
          inputMode="numeric" size={8} placeholder="金額" aria-label="金額"
          value={amountText} onChange={(e) => setAmountText(e.target.value)}
        />
      </div>
      <div className="inbox-actions">
        <CategorySelect type={item.type} value={categoryId} onChange={setCategoryId} />
        <button type="button" disabled={amount === null} onClick={() => amount !== null && repo.acceptInboxItem(item.id, amount, categoryId)}>
          登録
        </button>
        <button type="button" onClick={() => repo.ignoreInboxItem(item.id)}>登録しない</button>
      </div>
      {item.source === 'csv' && item.reason === 'transfer' && <TransferActions item={item} />}
      {item.reason === 'duplicate' && <p className="note">同じ金額の記録が複数あります。登録済みなら「登録しない」を選んでください。</p>}
      {item.rawText && (
        <details className="note">
          <summary>通知の内容</summary>
          <p className="raw">{item.rawText}</p>
        </details>
      )}
    </li>
  )
}

/** 自分の口座間の移動、カード代金、現金の引き出しを、収支から外す */
function TransferActions({ item }: { item: InboxItem }) {
  const accounts = useAccounts()
  const others = accounts.filter((a) => a.id !== item.accountId)
  const [other, setOther] = useState('')
  return (
    <div className="inbox-actions">
      <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="振替の相手">
        <option value="">現金・その他の口座</option>
        {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <button type="button" onClick={() => repo.transferInboxItem(item.id, other || null)}>振替にする</button>
    </div>
  )
}

interface Props {
  unconfirmed: Transaction[]
  cardless: Set<string>
  pending: InboxItem[]
  merged: InboxItem[]
}

/** 自動記録のうち、カテゴリや金額の確認が要るもの。なければ何も表示しない */
export function InboxPanel({ unconfirmed, cardless, pending, merged }: Props) {
  if (unconfirmed.length + pending.length + merged.length === 0) return null
  return (
    <div className="card inbox">
      {pending.length > 0 && (
        <>
          <h4>確認が必要 ({pending.length} 件)</h4>
          <ul className="inbox-list">{pending.map((i) => <PendingRow key={i.id} item={i} />)}</ul>
        </>
      )}
      {unconfirmed.length > 0 && (
        <>
          <h4>登録済み・未確認 ({unconfirmed.length} 件)</h4>
          <ul className="inbox-list">{unconfirmed.map((t) => <UnconfirmedRow key={t.id} tx={t} cardless={cardless.has(t.id)} />)}</ul>
          {unconfirmed.length > 1 && (
            <div className="row-actions" style={{ marginTop: 10 }}>
              <button type="button" onClick={() => repo.confirmTransactions(unconfirmed.map((t) => t.id))}>すべて OK</button>
            </div>
          )}
        </>
      )}
      {merged.length > 0 && (
        <details>
          <summary className="note">同じ支払いとしてまとめた記録 ({merged.length} 件)</summary>
          <ul className="inbox-list">
            {merged.map((i) => (
              <li key={i.id}>
                <div className="inbox-head">
                  <span className="note">{shortDate(i.date)}</span>
                  <span className="memo">{SOURCE_LABEL[i.source]} {i.merchant}</span>
                  <span className="amt">{i.amount !== null && formatYen(i.amount)}</span>
                </div>
                <div className="row-actions">
                  <button type="button" onClick={() => repo.unmergeInboxItem(i.id)}>別の支払いとして登録</button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
