import { useState } from 'react'
import { KIND_LABEL, totalAssets, type AccountBalance } from '../domain/accounts'
import { today } from '../domain/date'
import { formatSignedYen, formatYen } from '../domain/money'
import { decodeCsv, guessFormat, headerRow, matchesFormat, parseCsv, parseSignedYen, readStatement } from '../domain/statement'
import type { Account, AccountKind, StatementColumns, StatementFormat } from '../domain/types'
import type { StatementSummary } from '../db/repository'
import { CardScreen } from './CardScreen'
import { useAccounts, useBalances, useRecentTransfers } from './hooks'
import { repo } from './repo'

const yen = (n: number) => (n < 0 ? formatSignedYen(n) : formatYen(n))

interface Props {
  /** 詳細を表示するカード */
  cardId: string | null
  onOpenCard: (id: string | null) => void
}

export function AccountsScreen({ cardId, onOpenCard }: Props) {
  const accounts = useAccounts()
  const balances = useBalances()
  const card = accounts.find((a) => a.id === cardId && a.kind === 'card')
  if (card) return <CardScreen key={card.id} account={card} onBack={() => onOpenCard(null)} />
  return (
    <section>
      <h2 className="screen-title">口座</h2>
      <div className="card">
        {balances.size > 0 && (
          <div className="account-head">
            <span>資産の合計</span>
            <strong className="amt">{yen(totalAssets(accounts, balances))}</strong>
          </div>
        )}
        <p className="note">口座番号、ID、パスワードは入力しないでください。明細は、金融機関のサイトで保存した CSV から取り込みます。</p>
        {accounts.length === 0 && <p className="empty">口座はまだありません</p>}
        <ul className="account-list">
          {accounts.map((a) => <AccountRow key={a.id} account={a} balance={balances.get(a.id)} onOpenCard={onOpenCard} />)}
        </ul>
      </div>
      <AddAccount />
      <TransferList accounts={accounts} />
    </section>
  )
}

function AddAccount() {
  const [kind, setKind] = useState<AccountKind>('bank')
  const [name, setName] = useState('')
  const add = async () => {
    // 保存を待つ間に入力した次の名前を消さないよう、先に空にする
    setName('')
    await repo.saveAccount({ kind, name: name.trim() })
  }
  return (
    <div className="card">
      <h3>口座を追加</h3>
      <div className="account-form">
        <select value={kind} onChange={(e) => setKind(e.target.value as AccountKind)} aria-label="口座の種類">
          {Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <input placeholder="名前 (例: 三井住友銀行)" aria-label="口座の名前" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} />
        <button type="button" onClick={add} disabled={!name.trim()}>追加</button>
      </div>
    </div>
  )
}

interface Draft {
  rows: string[][]
  format: StatementFormat
  /** 登録済みの形式と見出しが異なる */
  changed: boolean
}

const resultText = (r: StatementSummary) =>
  `取り込み完了: 新規 ${r.accepted} 件、記録済みと統合 ${r.merged} 件、振替 ${r.transfers} 件` +
  (r.pending ? `、確認待ち ${r.pending} 件 (入力画面で確認)` : '') +
  (r.known ? `、取り込み済み ${r.known} 件` : '') +
  (r.unreadable ? `、金額を読み取れない行 ${r.unreadable} 件` : '')

function AccountRow({ account, balance, onOpenCard }: { account: Account; balance: AccountBalance | undefined; onOpenCard: (id: string) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [editing, setEditing] = useState(false)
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
    <li>
      <div className="account-head">
        <strong>{account.name}</strong>
        {account.kind !== 'card' && <span className="amt">{balance ? yen(balance.amount) : '残高なし'}</span>}
      </div>
      <p className="note">
        {KIND_LABEL[account.kind]}
        {account.kind !== 'card' && balance && ` / 残高の基準日 ${balance.asOf}`}
        {account.lastImportedOn && ` / 最終取り込み ${account.lastImportedOn}`}
      </p>
      <div className="row-actions">
        {account.kind === 'card' && <button type="button" onClick={() => onOpenCard(account.id)}>利用状況と設定</button>}
        {account.kind !== 'securities' && (
          <label className="file-button">
            明細 CSV を取り込む
            <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => { open(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        )}
        {account.kind !== 'card' && (
          <button type="button" onClick={() => setEditing(!editing)}>{account.kind === 'securities' ? '評価額を入力' : '残高を入力'}</button>
        )}
        <button
          type="button" className="danger"
          onClick={() => window.confirm(`「${account.name}」を一覧から外しますか? (取り込んだ取引は残ります)`) && repo.deleteAccount(account.id)}
        >
          削除
        </button>
      </div>
      {editing && <BalanceForm account={account} onDone={() => setEditing(false)} />}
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
    </li>
  )
}

function BalanceForm({ account, onDone }: { account: Account; onDone: () => void }) {
  const [text, setText] = useState('')
  const amount = parseSignedYen(text)
  const save = async () => {
    if (amount === null) return
    await repo.saveBalance(account.id, today(), amount)
    onDone()
  }
  return (
    <div className="add-row" style={{ marginTop: 8 }}>
      <input inputMode="numeric" placeholder="今日の金額 (円)" aria-label="今日の金額" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" onClick={save} disabled={amount === null}>保存</button>
    </div>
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

/** 初めての形式の CSV について、どの列を何として読むかを確認する */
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
      <p className="note">
        {draft.changed ? '前回と CSV の形式が異なります。' : ''}列の対応を確認してください。次回から同じ形式は自動で取り込みます。
      </p>
      <div className="columns">
        {FIELDS.map(([key, label]) => (
          <label key={key}>
            {label}
            <select value={columns[key] ?? ''} onChange={(e) => onChange({ ...columns, [key]: e.target.value === '' ? null : Number(e.target.value) })}>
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
      <div className="row-actions">
        <button type="button" onClick={onImport} disabled={rows.length === 0}>{rows.length} 件を取り込む</button>
        <button type="button" onClick={onCancel}>やめる</button>
      </div>
    </div>
  )
}

function TransferList({ accounts }: { accounts: Account[] }) {
  const transfers = useRecentTransfers()
  if (transfers.length === 0) return null
  const name = (id: string | null) => (id === null ? '現金・その他' : (accounts.find((a) => a.id === id)?.name ?? '削除した口座'))
  return (
    <details className="card">
      <summary>収支に含めない振替 (直近 90 日、{transfers.length} 件)</summary>
      <ul className="account-list" style={{ marginTop: 12 }}>
        {transfers.map((t) => (
          <li key={t.id}>
            <div className="account-head">
              <span>{name(t.fromAccountId)} → {name(t.toAccountId)}</span>
              <span className="amt">{formatYen(t.amount)}</span>
            </div>
            <p className="note">{t.date} {t.memo}</p>
            <div className="row-actions"><button type="button" onClick={() => repo.undoTransfer(t.id)}>確認待ちに戻す</button></div>
          </li>
        ))}
      </ul>
    </details>
  )
}
