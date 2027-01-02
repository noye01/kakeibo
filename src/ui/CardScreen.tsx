import { useState } from 'react'
import { cardSubscriptions, DEFAULT_CARD, summarizeCard } from '../domain/cards'
import { formatMonthDay as monthDay, isIsoDate, today } from '../domain/date'
import { formatYen, parseAmount } from '../domain/money'
import type { Account, CardBenefit, CardSettings } from '../domain/types'
import { faceProps } from './faces'
import { useCategoryNames, useData, useRecurringRules } from './hooks'
import { Meter } from './Meter'
import { repo } from './repo'
import { ScreenHead } from './ScreenHead'

const fullDate = (d: string) => `${d.slice(0, 4)}年${monthDay(d)}`

export function CardScreen({ account, onBack }: { account: Account; onBack: () => void }) {
  const card = account.card ?? DEFAULT_CARD
  const { txs, benefits, transfers } = useData()
  const [editing, setEditing] = useState(account.card === undefined)
  const look = faceProps(account)
  const s = summarizeCard(account.id, card, txs, benefits, today(), transfers)
  const inYear = benefits.filter((b) => b.accountId === account.id && b.date >= s.year.from && b.date <= s.year.to)
  return (
    <section>
      <ScreenHead title={account.name} onBack={onBack} />
      <div className={`plastic${look.kind}`} style={look.style}>
        <strong>{account.name}</strong>
        <div>
          <span>今の締め期間の決済額<small>{monthDay(s.period.from)}〜{monthDay(s.period.to)}</small></span>
          <span className="figure">{formatYen(Math.max(0, s.spend))}</span>
        </div>
      </div>

      <div className="tile-pair">
        <div className="card tile">
          <h3>次の支払い</h3>
          {s.nextPayment ? (
            <><p className="sub-figure">{monthDay(s.nextPayment.date)}</p><p className="note">{formatYen(Math.max(0, s.nextPayment.amount))}</p></>
          ) : <p className="note">締め日と支払日を登録すると表示します</p>}
        </div>
        <div className="card tile">
          <h3>ポイントの見込み</h3>
          {card.pointRateBp > 0 ? (
            <><p className="sub-figure">{formatYen(s.points)} 分</p><p className="note">{monthDay(s.year.from)}から。還元率 {card.pointRateBp / 100}%</p></>
          ) : <p className="note">還元率を登録すると表示します</p>}
        </div>
      </div>

      {s.target && card.target && (
        <div className="card tile">
          <h3>決済額の目標</h3>
          <p className="figure">{s.target.remaining > 0 ? `あと ${formatYen(s.target.remaining)}` : '達成'}</p>
          <Meter label="決済額の目標の達成率" parts={[{ ratio: s.target.ratio }]} />
          <p className="pair-line">
            <span>{formatYen(Math.max(0, s.target.spent))} / {formatYen(card.target.amount)}</span>
            <span>期限 {fullDate(card.target.to)}</span>
          </p>
        </div>
      )}

      {card.annualFee > 0 && (
        <div className="card tile">
          <h3>年会費の回収</h3>
          <p className="figure">{s.feeRemaining > 0 ? `あと ${formatYen(s.feeRemaining)}` : '回収済み'}</p>
          <Meter
            label="年会費の回収率"
            parts={[{ ratio: s.benefits / card.annualFee, className: 'benefit' }, { ratio: s.points / card.annualFee, className: 'points' }]}
          />
          <dl className="breakdown">
            <div><dt className="benefit">使った特典</dt><dd>{formatYen(s.benefits)}</dd></div>
            <div><dt className="points">ポイントの見込み</dt><dd>{formatYen(s.points)}</dd></div>
            <div><dt>年会費</dt><dd>{formatYen(card.annualFee)}</dd></div>
          </dl>
          <p className="note">対象期間 {fullDate(s.year.from)}〜{fullDate(s.year.to)}</p>
          <Benefits accountId={account.id} list={inYear} />
        </div>
      )}

      <Subscriptions accountId={account.id} />

      {editing ? (
        <CardForm account={account} card={card} onDone={() => setEditing(false)} />
      ) : (
        <div className="row-actions"><button type="button" onClick={() => setEditing(true)}>カードの設定を変更</button></div>
      )}
    </section>
  )
}

function Benefits({ accountId, list }: { accountId: string; list: CardBenefit[] }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const value = parseAmount(text)
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (value === null || !name.trim()) return
    await repo.addCardBenefit({ accountId, date: today(), name: name.trim(), value })
    setName('')
    setText('')
  }
  return (
    <details>
      <summary>使った特典を記録する ({list.length} 件)</summary>
      <ul className="recent">
        {[...list].sort((a, b) => b.date.localeCompare(a.date)).map((b) => (
          <li key={b.id}>
            <span>{b.name}<small>{monthDay(b.date)}</small></span>
            <span className="amt">{formatYen(b.value)}</span>
            <button type="button" className="danger" aria-label={`${b.name}を削除`} onClick={() => window.confirm(`「${b.name}」を削除しますか?`) && repo.deleteCardBenefit(b.id)}>削除</button>
          </li>
        ))}
      </ul>
      <form className="inline-form" onSubmit={add}>
        <label>特典の名前<input value={name} onChange={(e) => setName(e.target.value)} placeholder="例: 優待券" maxLength={40} /></label>
        <label>円に換算した額<input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <div className="row-actions"><button type="submit" disabled={value === null || !name.trim()}>今日の日付で記録</button></div>
      </form>
    </details>
  )
}

function Subscriptions({ accountId }: { accountId: string }) {
  const list = cardSubscriptions(accountId, useRecurringRules())
  const names = useCategoryNames()
  return (
    <div className="card tile">
      <div className="tile-head">
        <h3>このカードの定期払い</h3>
        {list.length > 0 && <strong className="amt">月 {formatYen(list.reduce((sum, r) => sum + r.amount, 0))}</strong>}
      </div>
      {list.length === 0 && <p className="note">設定の定期取引でこのカードを選ぶと表示します。</p>}
      <ul className="recent">
        {list.map((r) => (
          <li key={r.id}>
            <span>{r.memo || names.get(r.categoryId) || '(未分類)'}<small>毎月 {r.dayOfMonth} 日</small></span>
            <span className="amt">{formatYen(r.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const OFFSETS = [[0, '同じ月'], [1, '翌月'], [2, '翌々月']] as const

const toBp = (text: string): number | null => {
  const t = text.normalize('NFKC').trim()
  if (t === '') return 0
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null
  const bp = Math.round(Number(t) * 100)
  return bp <= 10_000 ? bp : null
}

function DaySelect({ value, onChange }: { value: number | null; onChange: (d: number | null) => void }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      <option value="">未登録</option>
      {DAYS.map((d) => <option key={d} value={d}>{d === 31 ? '末日' : `${d} 日`}</option>)}
    </select>
  )
}

function CardForm({ account, card, onDone }: { account: Account; card: CardSettings; onDone: () => void }) {
  const [draft, setDraft] = useState(card)
  const [fee, setFee] = useState(card.annualFee ? String(card.annualFee) : '')
  const [rate, setRate] = useState(card.pointRateBp ? String(card.pointRateBp / 100) : '')
  const [target, setTarget] = useState(card.target ? String(card.target.amount) : '')
  const [from, setFrom] = useState(card.target?.from ?? '')
  const [to, setTo] = useState(card.target?.to ?? '')
  const annualFee = /^[0０]*$/.test(fee.trim()) ? 0 : parseAmount(fee)
  const pointRateBp = toBp(rate)
  const noTarget = target.trim() === ''
  const targetAmount = parseAmount(target)
  const targetValid = noTarget || (targetAmount !== null && isIsoDate(from) && isIsoDate(to) && from <= to)
  const valid = annualFee !== null && pointRateBp !== null && targetValid

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    await repo.saveCard(account.id, { ...draft, annualFee, pointRateBp, target: noTarget ? null : { amount: targetAmount!, from, to } })
    onDone()
  }

  return (
    <form className="card inline-form" onSubmit={save}>
      <h3>カードの設定</h3>
      <p className="note">カード番号は入力しないでください。</p>
      <div className="form-grid">
        <label>締め日<DaySelect value={draft.closingDay} onChange={(closingDay) => setDraft({ ...draft, closingDay })} /></label>
        <label>支払日<DaySelect value={draft.paymentDay} onChange={(paymentDay) => setDraft({ ...draft, paymentDay })} /></label>
        <label>
          支払う月
          <select value={draft.paymentMonthOffset} onChange={(e) => setDraft({ ...draft, paymentMonthOffset: Number(e.target.value) as CardSettings['paymentMonthOffset'] })}>
            {OFFSETS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
        <label>
          利用通知
          <select value={draft.noticeSource ?? ''} onChange={(e) => setDraft({ ...draft, noticeSource: e.target.value === '' ? null : 'smbc-vpass-notice' })}>
            <option value="">なし</option>
            <option value="smbc-vpass-notice">三井住友カード</option>
          </select>
        </label>
        <label>年会費 (円)<input inputMode="numeric" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="無料" /></label>
        <label>
          年会費の開始月
          <select value={draft.feeMonth} onChange={(e) => setDraft({ ...draft, feeMonth: Number(e.target.value) })}>
            {MONTHS.map((m) => <option key={m} value={m}>{m} 月</option>)}
          </select>
        </label>
        <label>ポイント還元率 (%)<input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="例: 0.5" /></label>
        <label>決済額の目標 (円)<input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="なし" /></label>
        {!noTarget && (
          <>
            <label>目標の開始日<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>目標の期限<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </>
        )}
      </div>
      {!valid && <p className="error" role="alert">{targetValid ? '年会費か還元率の数値を確認してください' : '目標の金額と期間を入力してください'}</p>}
      <div className="row-actions">
        <button type="submit" disabled={!valid}>保存</button>
        {account.card && <button type="button" onClick={onDone}>やめる</button>}
      </div>
    </form>
  )
}
