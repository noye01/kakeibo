import { useState } from 'react'
import { duplicateCandidates, duplicateKey } from '../domain/suggest'
import { formatYen } from '../domain/money'
import type { Transaction } from '../domain/types'
import { native } from '../native'
import { useCategoryNames, useRecentTransactions, useSync } from './hooks'
import { PushRow } from './PushRow'
import { repo } from './repo'

export function SharingSection() {
  const { state } = useSync()
  if (!state)
    return native ? (
      <div className="card">
        <h3>家計簿の共有</h3>
        <p className="note">PC の管理画面で QR を表示し、この端末のカメラで読み取ると、ほかの端末と同じ家計簿を使えます。</p>
      </div>
    ) : null
  return (
    <>
      <div className="card">
        <h3>家計簿の共有</h3>
        <p>利用者: {state.member}</p>
        <p className="note">
          自宅の Wi-Fi に接続していて PC が起動しているときに、自動で同期します。PC に接続できない間も、すべての機能を使えます。
        </p>
        {!native && <PushRow />}
      </div>
      <Duplicates />
    </>
  )
}

const DISMISSED_KEY = 'kakeibo.notDuplicates'

/** 2 人とも入力した可能性がある取引。候補がなければ何も表示しない */
function Duplicates() {
  const [dismissed, setDismissed] = useState<string[]>(() => JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]'))
  const names = useCategoryNames()
  const pairs = duplicateCandidates(useRecentTransactions()).filter((p) => !dismissed.includes(duplicateKey(p)))
  if (pairs.length === 0) return null

  const dismiss = (key: string) => {
    const next = [...dismissed, key]
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
    setDismissed(next)
  }
  const label = (t: Transaction) => `${t.createdBy}: ${names.get(t.categoryId) ?? '(未分類)'} ${t.memo}`

  return (
    <div className="card inbox">
      <h3>重複の可能性がある取引 ({pairs.length} 組)</h3>
      <ul className="inbox-list">
        {pairs.map((p) => (
          <li key={duplicateKey(p)}>
            <div className="inbox-head">
              <span className="note">{Number(p[0].date.slice(5, 7))}/{Number(p[0].date.slice(8))}</span>
              <span className="memo">2 人とも入力</span>
              <span className="amt">{formatYen(p[0].amount)}</span>
            </div>
            {p.map((t) => (
              <div key={t.id} className="dup-row">
                <span>{label(t)}</span>
                <button type="button" className="danger" onClick={() => repo.deleteTransaction(t.id)}>これを削除</button>
              </div>
            ))}
            <button type="button" onClick={() => dismiss(duplicateKey(p))}>別の取引なので両方残す</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
