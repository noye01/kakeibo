import { useState } from 'react'
import type { StatementSummary } from '../db/repository'
import { today } from '../domain/date'
import { formatSignedYen } from '../domain/money'
import { decodeCsv, guessFormat, headerRow, matchesFormat, parseCsv, readStatement } from '../domain/statement'
import type { Account, StatementColumns, StatementFormat } from '../domain/types'
import { repo } from './repo'

interface Draft {
  rows: string[][]
  format: StatementFormat
  /** 登録済みの形式と見出しが異なる */
  changed: boolean
}

const resultText = (r: StatementSummary) =>
  `取り込み完了: 新規 ${r.accepted} 件、記録済みと統合 ${r.merged} 件、振替 ${r.transfers} 件` +
  (r.pending ? `、確認待ち ${r.pending} 件 (ホームで確認)` : '') +
  (r.known ? `、取り込み済み ${r.known} 件` : '') +
  (r.unreadable ? `、金額を読み取れない行 ${r.unreadable} 件` : '')

/** 明細 CSV の取り込み。初めての形式では、列の対応を確認する */
export function CsvImport({ account }: { account: Account }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const run = async (rows: string[][], format: StatementFormat) => {
    const statement = readStatement(rows, format.columns)
    if (statement.rows.length === 0) throw new Error('明細が見つかりません')
    setMessage(resultText(await repo.importStatement(account.id, statement, format, today())))
    setDraft(null)
  }

  const guard = async (fn: () => Promise<void>) => {
    setMessage('')
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(`取り込み失敗: ${(e as Error).message}`)
    }
  }

  const open = (file: File | undefined) =>
    guard(async () => {
      if (!file) return
      const rows = parseCsv(decodeCsv(await file.arrayBuffer()))
      if (account.format && matchesFormat(rows, account.format)) return run(rows, account.format)
      const format = guessFormat(rows)
      if (!format) throw new Error('日付と金額の列が見つかりません。明細の CSV か確認してください')
      setDraft({ rows, format, changed: account.format !== null })
    })

  return (
    <>
      <label className="ghost file">
        明細 CSV を取り込む
        <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} />
      </label>
      {account.lastImportedOn && !message && <p className="m center">最終取り込み {account.lastImportedOn}</p>}
      {draft && (
        <FormatForm
          draft={draft}
          onChange={(columns) => setDraft({ ...draft, format: { ...draft.format, columns } })}
          onImport={() => guard(() => run(draft.rows, draft.format))}
          onCancel={() => setDraft(null)}
        />
      )}
      {message && <p className="flash" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

const FIELDS: ReadonlyArray<[keyof StatementColumns, string]> = [
  ['date', '日付'],
  ['description', '店名・摘要'],
  ['out', '出金・利用額'],
  ['in', '入金'],
  ['signed', '入出金 (1 列)'],
  ['balance', '残高'],
]

function FormatForm({ draft, onChange, onImport, onCancel }: {
  draft: Draft
  onChange: (c: StatementColumns) => void
  onImport: () => void
  onCancel: () => void
}) {
  const { columns } = draft.format
  const { rows } = readStatement(draft.rows, columns)
  const width = Math.max(...draft.rows.map((r) => r.length))
  const names = headerRow(draft.rows, draft.format)
  return (
    <div>
      <p className="m">
        {draft.changed ? '前回と CSV の形式が異なります。' : ''}列の対応を確認してください。次回から同じ形式は自動で取り込みます。
      </p>
      <div className="columns">
        {FIELDS.map(([key, label]) => (
          <label key={key} className="lab">
            {label}
            <select className="field pick" value={columns[key] ?? ''} onChange={(e) => onChange({ ...columns, [key]: e.target.value === '' ? null : Number(e.target.value) })}>
              {key !== 'date' && key !== 'description' && <option value="">なし</option>}
              {Array.from({ length: width }, (_, i) => <option key={i} value={i}>{names?.[i] || `${i + 1} 列目`}</option>)}
            </select>
          </label>
        ))}
      </div>
      <table className="preview">
        <tbody>
          {rows.slice(0, 5).map((r, i) => (
            <tr key={i}>
              <td>{r.date}</td>
              <td>{r.description}</td>
              <td className="num">{formatSignedYen(r.direction === 'in' ? r.amount : -r.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="go" onClick={onImport} disabled={rows.length === 0}>{rows.length} 件を取り込む</button>
      <button type="button" className="ghost" onClick={onCancel}>やめる</button>
    </div>
  )
}
