import { useEffect, useRef, useState } from 'react'
import { isActive } from '../domain/accounts'
import { addMonths, formatMonthDay, formatYearMonth, isIsoDate, yearMonthOf } from '../domain/date'
import { formatYen, readYen } from '../domain/money'
import { guessSection, guessUnit, incomeCandidates, KIND_NAME, mismatches, SECTIONS } from '../domain/payslip'
import type { Payslip, PayslipItem, PayslipKind, PayslipSection } from '../domain/types'
import { Chips, Form, Select, TextField, yenText } from './fields'
import { useAccounts, useData } from './hooks'
import { canReadPhoto } from '../ocr/client'
import { applyPhoto, edit, inherit, newKey, readItem, TOTALS, type Draft, type DraftItem } from './payslipDraft'
import { PhotoSheet } from './PhotoSheet'
import { repo } from './repo'
import { ScreenHead } from './ScreenHead'
import { Sheet } from './Sheet'
import { act } from './toast'

/** 途中で画面を離れても、入力をやり直さずに済むようにする。アプリを閉じると消える */
let kept: Draft | null = null

const NEW = 'new'
const NO_ACCOUNT = ''

export function PayslipForm({ payslip, onBack, onSaved }: { payslip?: Payslip; onBack: () => void; onSaved: (id: string) => void }) {
  const { today, payslips, txs, rules } = useData()
  const banks = useAccounts().filter((a) => a.kind === 'bank' && isActive(a))
  const fresh = (kind: PayslipKind = 'salary') => (payslip ? edit(payslip, payslips) : inherit(payslips, kind, today))
  const [resumed, setResumed] = useState(() => kept !== null && kept.id === payslip?.id)
  const [draft, setDraft] = useState<Draft>(() => (resumed ? kept! : fresh()))
  const [touched, setTouched] = useState(resumed)
  const change = (d: Partial<Draft>) => { setTouched(true); setDraft({ ...draft, ...d }) }
  const saved = useRef(false)
  useEffect(() => {
    if (touched && !saved.current) kept = draft
  }, [draft, touched])

  const [editing, setEditing] = useState<DraftItem | 'add' | null>(null)
  const [photo, setPhoto] = useState<File | null>(null)
  const [found, setFound] = useState<number | null>(null)
  const [acceptedText, setAccepted] = useState('')
  const [same, setSame] = useState<'overwrite' | 'separate' | null>(null)
  const [income, setIncome] = useState<string | null>(null)
  const [account, setAccount] = useState<string | null>(null)

  const setItem = (key: number, d: Partial<DraftItem>) => change({ items: draft.items.map((i) => (i.key === key ? { ...i, ...d } : i)) })
  const values = draft.items.map(readItem)
  const totals = { gross: readYen(draft.totals.gross), deductions: readYen(draft.totals.deductions), net: readYen(draft.totals.net) }
  const broken = draft.items.find((_, n) => values[n] === null)
  const missing = TOTALS.find(([k]) => totals[k] === null)
  const items: PayslipItem[] = draft.items.map(({ section, name, unit }, n) => ({ section, name, value: values[n] ?? 0, ...(unit && { unit }) }))
  const ready = !broken && !missing
  const input = { kind: draft.kind, payDate: draft.payDate, month: addMonths(yearMonthOf(draft.payDate || today), draft.offset), items, gross: totals.gross ?? 0, deductions: totals.deductions ?? 0, net: totals.net ?? 0 }
  const wrong = ready ? mismatches(input) : []
  const wrongText = JSON.stringify(wrong)

  const twin = payslips.find((p) => p.id !== payslip?.id && p.payDate === draft.payDate && p.kind === draft.kind)
  const target = payslip ?? (twin && same === 'overwrite' ? twin : undefined)
  const linked = target?.transactionId ? txs.some((t) => t.id === target.transactionId) : false
  const dated = isIsoDate(draft.payDate)
  const candidates = ready && dated && !linked && input.net > 0 ? incomeCandidates({ ...input, id: target?.id }, txs, rules, payslips) : []
  // 同じ額の収入があれば、それを選んでおく。額の違う定期取引だけなら、直してよいか必ず選んでもらう
  const chosen = candidates.some((c) => c.id === income) || income === NEW ? income : candidates[0]?.amount === input.net ? candidates[0].id : candidates.length > 0 ? null : NEW
  const lastAccount = txs.find((t) => t.id === draft.before?.transactionId)?.accountId
  const bank = account ?? banks.find((b) => b.id === lastAccount)?.id ?? NO_ACCOUNT

  const error = !dated ? '支給日を選んでください。'
    : draft.items.length === 0 ? '支給と控除の項目を足してください。'
    : broken ? `「${broken.name}」を${broken.section === 'work' ? (broken.unit === 'time' ? '「12:30」か「12.5」の形' : '日数') : '数字'}で入れてください。`
    : missing ? `${missing[1]}を入れてください。`
    : wrong.length > 0 && acceptedText !== wrongText ? '合計が合いません。額を直すか、「差があるまま保存する」を選んでください。'
    : twin && !payslip && !same ? '同じ日の明細をどうするか選んでください。'
    : chosen === null ? '収入の記録をどうするか選んでください。' : null

  const save = () => {
    saved.current = true
    kept = null
    const id = target?.id ?? crypto.randomUUID()
    onSaved(id)
    void act(`${formatYearMonth(input.month)}分の${KIND_NAME[input.kind]}明細を保存しました`, () =>
      repo.savePayslip({ ...input, id }, { link: chosen === NEW ? null : chosen, accountId: bank || null }))
  }
  const reset = () => { kept = null; setResumed(false); setTouched(false); setDraft(fresh(draft.kind)) }

  return (
    <section className="payslip-form">
      <ScreenHead title={payslip ? '明細を直す' : '明細を入れる'} onBack={onBack} />
      {resumed && <p className="hd"><span className="m">前に入れた途中の内容です。</span><button type="button" className="txt" onClick={reset}>最初から</button></p>}
      <Form error={error} action="保存する" onSave={save}>
        {!payslip && (
          <Chips
            label="種類" options={[['salary', '給与'], ['bonus', '賞与']]} value={draft.kind}
            onPick={(kind) => (touched ? change({ kind }) : setDraft(fresh(kind)))}
          />
        )}
        <div className="pair-f">
          <label className="lab">支給日<input type="date" className="field pick" value={draft.payDate} onChange={(e) => change({ payDate: e.target.value })} /></label>
          <Select label="対象月" value={draft.offset} onChange={(v) => change({ offset: Number(v) })}>
            {[-3, -2, -1, 0, 1].map((n) => <option key={n} value={n}>{formatYearMonth(addMonths(yearMonthOf(dated ? draft.payDate : today), n))}</option>)}
          </Select>
        </div>
        {draft.before && !payslip && <p className="m">{formatYearMonth(draft.before.month)}分の項目と額を引き継いでいます。変わったところだけ直してください。</p>}

        {canReadPhoto && (
          <>
            <div className="pair-b">
              <PhotoButton label="撮影して読む" capture onPick={setPhoto} />
              <PhotoButton label="画像から読む" onPick={setPhoto} />
            </div>
            <p className="m">画像はこの端末の中だけで読み、保存も送信もしません。会社が撮影を認めていないときは、手で入れてください。</p>
            {found !== null && <p role="status" className={found > 0 ? 'up' : 'down'}>{found > 0 ? `${found} 件を入れました。「要確認」の項目と合計を、明細と見比べてください。` : '読み取れませんでした。正面から撮り直すか、手で入れてください。'}</p>}
          </>
        )}

        {SECTIONS.map(([section, title]) => {
          const rows = draft.items.filter((i) => i.section === section)
          return rows.length > 0 && (
            <div key={section} className="tile list">
              <h3 className="pf-title">{title}</h3>
              {rows.map((i) => (
                <div key={i.key} className="pf">
                  <button type="button" aria-label={`${i.name}の名前と区分を変える`} onClick={() => setEditing(i)}>
                    <span>{i.name}</span>
                    {i.unsure ? <small className="check-me">要確認</small> : i.before !== undefined && i.text !== i.before && <small>前回 {i.before || '0'}</small>}
                  </button>
                  <input
                    className="field n" aria-label={`${i.name} (${i.section !== 'work' ? '円' : i.unit === 'time' ? '時間' : '日'})`} autoComplete="off"
                    inputMode={i.section === 'work' ? (i.unit === 'time' ? 'text' : 'decimal') : 'numeric'} placeholder={i.unit === 'time' ? '0:00' : '0'}
                    value={i.text} onChange={(e) => setItem(i.key, { text: e.target.value, unsure: false })}
                    onBlur={() => { const n = i.section === 'work' ? null : readYen(i.text, true); if (n !== null && yenText(n) !== i.text) setItem(i.key, { text: yenText(n) }) }}
                  />
                </div>
              ))}
            </div>
          )
        })}
        <button type="button" className="ghost" onClick={() => setEditing('add')}>項目を足す</button>

        <div className="tile list">
          <h3 className="pf-title">合計 (明細に書かれた額)</h3>
          {TOTALS.map(([k, name]) => (
            <div key={k} className="pf">
              <span><span>{name}</span>{draft.before && <small>前回 {yenText(draft.before[k])}</small>}</span>
              <input
                className="field n" aria-label={`${name} (円)`} inputMode="numeric" autoComplete="off" value={draft.totals[k]}
                onChange={(e) => change({ totals: { ...draft.totals, [k]: e.target.value } })}
                onBlur={() => totals[k] !== null && yenText(totals[k]) !== draft.totals[k] && change({ totals: { ...draft.totals, [k]: yenText(totals[k]) } })}
              />
            </div>
          ))}
          <div role="status">
            {ready && draft.items.length > 0 && wrong.length === 0 && <p className="up pf-note">内訳と合計が一致しています</p>}
            {wrong.map((c) => (
              <p key={c.label} className="down pf-note">
                {c.label}が {formatYen(Math.abs(c.written - c.calculated))} 合いません ({c.label === '差引支給額' ? '総支給額 − 控除合計' : '内訳の合計'}は {c.calculated < 0 ? '-' : ''}{formatYen(Math.abs(c.calculated))})
              </p>
            ))}
          </div>
          {wrong.length > 0 && <div className="chips pf-note"><button type="button" aria-pressed={acceptedText === wrongText} onClick={() => setAccepted(acceptedText === wrongText ? '' : wrongText)}>差があるまま保存する</button></div>}
        </div>

        {twin && !payslip && (
          <Chips label={`${formatMonthDay(draft.payDate)}の${KIND_NAME[draft.kind]}明細は、すでにあります`} options={[['overwrite', '上書きする'], ['separate', '別の明細として足す']]} value={same} onPick={setSame} />
        )}
        {candidates.length > 0 && (
          <Chips
            label="収入の記録" value={chosen} onPick={setIncome}
            options={[
              ...candidates.map((c) => [c.id, `${formatMonthDay(c.date)} ${c.memo || '収入'} ${formatYen(c.amount)}${c.upcoming ? ' (定期取引の予定)' : ''}${c.amount === input.net ? 'と同じもの' : ` を ${formatYen(input.net)} に直す`}`] as const),
              [NEW, '別の収入として記録する'] as const,
            ]}
          />
        )}
        {ready && !linked && input.net > 0 && chosen === NEW && banks.length > 0 && (
          <Chips label="入金先" value={bank} onPick={setAccount} options={[...banks.map((b) => [b.id, b.name] as const), [NO_ACCOUNT, '決めない'] as const]} />
        )}
        <p className="m">収入に数えるのは差引支給額だけです。氏名、社員番号、会社名、口座番号は入れないでください。</p>
      </Form>
      {photo && (
        <PhotoSheet
          file={photo} onClose={() => setPhoto(null)}
          onRead={(r) => { const next = applyPhoto(draft, r, payslips); setFound(next.found); if (next.found > 0) change(next.draft) }}
        />
      )}
      {editing && (
        <ItemSheet
          item={editing === 'add' ? null : editing} history={payslips} onClose={() => setEditing(null)}
          onSave={(d) => (editing === 'add' ? change({ items: [...draft.items, { ...d, key: newKey(), text: '' }] }) : setItem(editing.key, { ...d, ...(d.section !== editing.section && (d.section === 'work' || editing.section === 'work') && { text: '' }) }))}
          onRemove={() => editing !== 'add' && change({ items: draft.items.filter((i) => i.key !== editing.key) })}
        />
      )}
    </section>
  )
}

function PhotoButton({ label, capture, onPick }: { label: string; capture?: boolean; onPick: (f: File) => void }) {
  return (
    <label className="ghost file">
      {label}
      <input type="file" accept="image/*" capture={capture ? 'environment' : undefined} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f) }} />
    </label>
  )
}

type ItemHead = Pick<DraftItem, 'section' | 'name' | 'unit'>

function ItemSheet({ item, history, onClose, onSave, onRemove }: { item: DraftItem | null; history: Payslip[]; onClose: () => void; onSave: (d: ItemHead) => void; onRemove: () => void }) {
  const [name, setName] = useState(item?.name ?? '')
  const [picked, setPicked] = useState<PayslipSection | null>(item?.section ?? null)
  const [unitPicked, setUnit] = useState(item?.unit ?? null)
  const section = picked ?? guessSection(name.trim(), history)
  const unit = unitPicked ?? guessUnit(name)
  return (
    <Sheet label={item ? '項目を変える' : '項目を足す'} onClose={onClose}>
      {(close) => (
        <Form
          title={item ? '項目を変える' : '項目を足す'} action={item ? '変える' : '足す'} error={name.trim() ? null : '明細に書かれた名前を入れてください。'}
          onSave={() => { onSave({ name: name.trim(), section, unit: section === 'work' ? unit : undefined }); close() }}
          more={item && <button type="button" className="ghost red" onClick={() => { onRemove(); close() }}>この項目を消す</button>}
        >
          <TextField label="名前" value={name} onChange={setName} max={30} />
          <Chips label="区分" options={SECTIONS} value={section} onPick={setPicked} />
          {section === 'work' && <Chips label="単位" options={[['time', '時間'], ['day', '日']]} value={unit} onPick={setUnit} />}
        </Form>
      )}
    </Sheet>
  )
}
