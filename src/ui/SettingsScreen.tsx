import { useEffect, useState } from 'react'
import { parseBackup } from '../domain/backup'
import { transactionsToCsv } from '../domain/csv'
import { currentYearMonth, today } from '../domain/date'
import { formatYen, parseAmount } from '../domain/money'
import type { Category, TxType } from '../domain/types'
import { native } from '../native'
import { sharing } from '../sync/client'
import { useAccounts, useCategories, useRecurringRules } from './hooks'
import { useMethods } from './method'
import { repo } from './repo'
import { ScreenHead } from './ScreenHead'
import { SharingSection } from './SharingSection'
import { requestPersistentStorage } from './storage'

const LAST_BACKUP_KEY = 'kakeibo.lastBackupAt'

const download = (filename: string, content: string, type: string) => {
  // Android の WebView は blob URL のダウンロードに対応しないため、ネイティブ側の保存画面を使う
  if (native) return native.saveFile(filename, type, content)
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  return (
    <section>
      <ScreenHead title="設定" onBack={onBack} />
      {sharing && <SharingSection />}
      {native && <AutoRecordSection />}
      <BackupSection />
      <CategorySection type="expense" />
      <CategorySection type="income" />
      <RecurringSection />
    </section>
  )
}

function AutoRecordSection() {
  const [granted, setGranted] = useState(() => native?.hasNoticeAccess() ?? false)

  const [mailHidden] = useState(() => Date.now() - Number(native?.mailHiddenAt?.() ?? 0) < 7 * 86_400_000)

  useEffect(() => {
    const refresh = () => setGranted(native?.hasNoticeAccess() ?? false)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <div className="card">
      <h3>支払いの自動記録</h3>
      <p className="note">
        PayPay、Vpass、三井住友銀行、おサイフケータイのアプリの通知を読み取ります。Olive のデビットは、三井住友カードから届く利用のお知らせのメールだけを、Outlook アプリの通知から読み取ります。モバイル Suica は、乗車や買い物のたびに支出として記録し、チャージは支出に数えません。ほかの通知は保存しません。PayPay は、店での残高払いの通知が出ないことがあります。そのときは、取引の詳細のスクリーンショットを「共有」で家計簿に渡すと、端末の中で読み取って記録できます。通信する相手は、共有を設定した場合の自宅の PC だけです。
      </p>
      <p>{granted ? '通知へのアクセス: 許可済み' : '通知へのアクセスが許可されていないため、自動記録は停止しています。'}</p>
      {mailHidden && (
        <p className="note">
          Android が確認コードを含むとみなして内容を隠したため、読み取れなかった Outlook の通知があります。デビットの支払いが記録されていないときは、手で入力してください。
        </p>
      )}
      <div className="row-actions">
        <button type="button" onClick={() => native?.openNoticeSettings()}>通知へのアクセスを設定</button>
        {!granted && <button type="button" onClick={() => native?.openAppSettings()}>アプリ情報を開く</button>}
      </div>
      {!granted && (
        <p className="note">
          「制限付き設定」と表示されて許可できない場合は、アプリ情報の右上のメニューから「制限付き設定を許可」を選び、もう一度設定してください。
        </p>
      )}
    </div>
  )
}

function BackupSection() {
  const [message, setMessage] = useState('')
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [lastBackup, setLastBackup] = useState(() => localStorage.getItem(LAST_BACKUP_KEY))

  useEffect(() => {
    requestPersistentStorage().then(setPersisted)
  }, [])

  const exportJson = async () => {
    const b = await repo.exportBackup()
    download(`kakeibo-backup-${today()}.json`, JSON.stringify(b), 'application/json')
    const at = new Date().toLocaleString('ja-JP')
    localStorage.setItem(LAST_BACKUP_KEY, at)
    setLastBackup(at)
  }

  const exportCsv = async () => {
    const b = await repo.exportBackup()
    download(`kakeibo-${today()}.csv`, transactionsToCsv(b.transactions, b.categories), 'text/csv')
  }

  const importJson = async (file: File | undefined) => {
    if (!file) return
    try {
      const { backup, rejected } = parseBackup(await file.text())
      const r = await repo.importBackup(backup)
      setMessage(
        `取り込み完了: 取引 ${r.transactions} 件、カテゴリ ${r.categories} 件、定期 ${r.recurringRules} 件を更新` +
          (rejected ? ` (不正データ ${rejected} 件を除外)` : ''),
      )
    } catch (e) {
      setMessage(`取り込み失敗: ${(e as Error).message}`)
    }
  }

  return (
    <div className="card">
      <h3>バックアップ・端末間の移行</h3>
      <p className="note">
        {sharing
          ? 'データはこの端末と、共有を設定した自宅の PC にだけ保存されます。別の版の家計簿に入力した内容は、そちらで JSON を書き出し、ここで取り込むと移せます。JSON には、あなたの給与明細の内訳も含まれます。'
          : 'データはこの端末のブラウザ内にのみ保存されます。別端末へは JSON を書き出し、移行先で取り込んでください (更新日時が新しい方を採用してマージ)。'}
      </p>
      <p className="note">最終バックアップ: {lastBackup ?? 'なし'} / ストレージ永続化: {persisted === null ? '確認中' : persisted ? '有効' : '未許可'}</p>
      <div className="row-actions">
        <button type="button" onClick={exportJson}>JSON 書き出し</button>
        <button type="button" onClick={exportCsv}>CSV 書き出し</button>
        <label className="file-button">
          JSON 取り込み
          <input type="file" accept="application/json,.json" onChange={(e) => { importJson(e.target.files?.[0]); e.target.value = '' }} />
        </label>
      </div>
      <p className="flash" role="status">{message}</p>
    </div>
  )
}

function CategorySection({ type }: { type: TxType }) {
  const all = useCategories()
  const list = all.filter((c) => c.type === type)
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  const save = (c: Category, patch: Partial<Category>) => repo.saveCategory({ ...c, ...patch })

  const move = async (i: number, d: -1 | 1) => {
    const a = list[i], b = list[i + d]
    if (!a || !b) return
    await save(a, { sortOrder: b.sortOrder })
    await save(b, { sortOrder: a.sortOrder })
  }

  const add = async () => {
    const n = name.trim()
    if (!n) return
    const maxOrder = Math.max(0, ...all.map((c) => c.sortOrder))
    await repo.saveCategory({ name: n, type, sortOrder: maxOrder + 1, hidden: false })
    setName('')
  }

  const remove = async (c: Category) => {
    if (!window.confirm(`「${c.name}」を削除しますか?`)) return
    const ok = await repo.deleteCategory(c.id)
    setError(ok ? '' : `「${c.name}」は取引で使用中のため削除できません。非表示にしてください。`)
  }

  return (
    <div className="card">
      <h3>{type === 'expense' ? '支出' : '収入'}カテゴリ</h3>
      <ul className="cat-list">
        {list.map((c, i) => (
          <li key={c.id} className={c.hidden ? 'hidden-cat' : ''}>
            <input
              key={c.name}
              aria-label="カテゴリ名"
              defaultValue={c.name}
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== c.name) save(c, { name: v })
                else e.target.value = c.name
              }}
            />
            <button type="button" aria-label="上へ" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
            <button type="button" aria-label="下へ" onClick={() => move(i, 1)} disabled={i === list.length - 1}>↓</button>
            <button type="button" onClick={() => save(c, { hidden: !c.hidden })}>{c.hidden ? '表示' : '非表示'}</button>
            <button type="button" className="danger" onClick={() => remove(c)}>削除</button>
          </li>
        ))}
      </ul>
      <div className="add-row">
        <input placeholder="新しいカテゴリ" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} />
        <button type="button" onClick={add} disabled={!name.trim()}>追加</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}

function RecurringSection() {
  const rules = useRecurringRules()
  const methods = useMethods()
  const banks = useAccounts().filter((a) => a.kind === 'bank')
  const cards = [...methods, ...banks]
  const [accountId, setAccountId] = useState('')
  const categories = useCategories()
  const names = new Map(categories.map((c) => [c.id, c.name]))
  const [type, setType] = useState<TxType>('expense')
  const [day, setDay] = useState(25)
  const [amountText, setAmountText] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [memo, setMemo] = useState('')
  const options = categories.filter((c) => c.type === type && !c.hidden)
  const amount = parseAmount(amountText)
  const effectiveCat = options.some((c) => c.id === categoryId) ? categoryId : options[0]?.id ?? ''

  const add = async () => {
    if (amount === null || !effectiveCat) return
    // 今月の指定日を過ぎている場合は今月分を登録済みとみなし、翌月から生成する
    const passed = Number(today().slice(8)) >= day
    await repo.saveRecurringRule({
      type, dayOfMonth: day, amount, categoryId: effectiveCat, memo: memo.trim(), active: true,
      ...(accountId && type === 'expense' && { accountId }),
      lastGenerated: passed ? currentYearMonth() : null,
    })
    await repo.applyRecurring(today())
    setAmountText('')
    setMemo('')
  }

  return (
    <div className="card">
      <h3>定期取引 (毎月自動登録)</h3>
      <ul className="rule-list">
        {rules.map((r) => (
          <li key={r.id} className={r.active ? '' : 'hidden-cat'}>
            <span>毎月 {r.dayOfMonth} 日</span>
            <span>{names.get(r.categoryId) ?? '(未分類)'} {r.memo}</span>
            <span className={`amt ${r.type}`}>{formatYen(r.amount)}</span>
            {cards.length > 0 && r.type === 'expense' && (
              <select
                className="rule-card" aria-label={`${r.memo || names.get(r.categoryId) || ''}の支払い方法`} value={cards.some((c) => c.id === r.accountId) ? r.accountId : ''}
                onChange={(e) => { const { accountId: _, ...rest } = r; repo.saveRecurringRule({ ...rest, ...(e.target.value && { accountId: e.target.value }) }) }}
              >
                <option value="">支払い方法の指定なし</option>
                {cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <button type="button" onClick={() => repo.saveRecurringRule({ ...r, active: !r.active })}>
              {r.active ? '停止' : '再開'}
            </button>
            <button type="button" className="danger" onClick={() => window.confirm('この定期取引を削除しますか? (登録済みの取引は残ります)') && repo.deleteRecurringRule(r.id)}>削除</button>
          </li>
        ))}
      </ul>
      <div className="rule-form">
        <select value={type} onChange={(e) => setType(e.target.value as TxType)} aria-label="区分">
          <option value="expense">支出</option>
          <option value="income">収入</option>
        </select>
        <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="日">
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d} 日</option>)}
        </select>
        <select value={effectiveCat} onChange={(e) => setCategoryId(e.target.value)} aria-label="カテゴリ">
          {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input inputMode="numeric" placeholder="金額" aria-label="金額" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        <input placeholder="メモ (例: 家賃)" aria-label="メモ" value={memo} onChange={(e) => setMemo(e.target.value)} />
        {cards.length > 0 && type === 'expense' && (
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="支払い方法">
            <option value="">支払い方法の指定なし</option>
            {cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <button type="button" onClick={add} disabled={amount === null || !effectiveCat}>追加</button>
      </div>
      <p className="note">指定日を過ぎた月の取引はアプリ起動時に自動登録されます。</p>
    </div>
  )
}
