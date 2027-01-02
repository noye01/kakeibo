import { useState } from 'react'
import { formatMonthDay, formatYearMonth, yearMonthOf } from '../domain/date'
import { formatSignedYen, formatYen } from '../domain/money'
import { compareItems, formatWork, isDeduction, KIND_NAME, mismatches, payslipTrend, payslipYears, previousPayslip, SECTIONS, workText, type ItemChange } from '../domain/payslip'
import type { Payslip } from '../domain/types'
import { useBack } from './back'
import { useData } from './hooks'
import { PayslipForm } from './PayslipForm'
import { repo } from './repo'
import { ScreenHead } from './ScreenHead'
import { Sheet } from './Sheet'
import { act } from './toast'

const TREND_MONTHS = 6

/** 給与明細の一覧と入力。start が new のときは、入力から始める */
export function PayslipScreen({ start, onBack }: { start: 'list' | 'new'; onBack: () => void }) {
  const { payslips } = useData()
  const [form, setForm] = useState<'new' | Payslip | null>(start === 'new' ? 'new' : null)
  const [picked, setPicked] = useState<string | null>(null)
  const leave = () => (form === 'new' && start === 'new' ? onBack() : setForm(null))
  useBack(form !== null, leave)
  if (form) return <PayslipForm key={form === 'new' ? 'new' : form.id} payslip={form === 'new' ? undefined : form} onBack={leave} onSaved={(id) => { setPicked(id); setForm(null); window.scrollTo(0, 0) }} />

  const index = Math.max(0, payslips.findIndex((p) => p.id === picked))
  const shown = payslips[index]
  return (
    <section>
      <ScreenHead title="給与明細" onBack={onBack} />
      {shown ? (
        <>
          <div className="month-nav">
            <button type="button" aria-label="前の明細" disabled={index === payslips.length - 1} onClick={() => setPicked(payslips[index + 1].id)}>‹</button>
            <h2>{formatYearMonth(shown.month)}分{shown.kind === 'bonus' && ' 賞与'}</h2>
            <button type="button" aria-label="次の明細" disabled={index === 0} onClick={() => setPicked(payslips[index - 1].id)}>›</button>
          </div>
          <Detail payslip={shown} onEdit={() => { setForm(shown); window.scrollTo(0, 0) }} />
          <button type="button" className="go" onClick={() => { setForm('new'); window.scrollTo(0, 0) }}>次の明細を入れる</button>
          <Trend />
          <Years />
        </>
      ) : (
        <div className="tile empty-tile">
          <b>明細はまだありません</b>
          <p className="m">支給と控除の内訳、残業時間を月ごとに残せます。2 回目からは、前回と変わったところだけ入れます。</p>
          <button type="button" className="go" onClick={() => setForm('new')}>明細を入れる</button>
        </div>
      )}
      <p className="m">明細の内訳は、あなたの端末と自宅の PC にだけ保存します。家計簿を共有している人に届くのは、手取りの収入だけです。</p>
    </section>
  )
}

const change = (i: ItemChange): string | null => {
  if (i.before === null) return '今回から'
  const d = i.value - i.before
  if (d === 0) return null
  if (i.section !== 'work') return `前回より ${formatSignedYen(d)}`
  const size = Math.abs(d)
  return `前回より ${d < 0 ? '-' : '+'}${i.unit === 'time' ? workText(size, 'time') : `${Number(size.toFixed(2))}日`}`
}

function Detail({ payslip: p, onEdit }: { payslip: Payslip; onEdit: () => void }) {
  const { payslips, txs } = useData()
  const [removing, setRemoving] = useState(false)
  const prev = previousPayslip(payslips, p.kind, p.payDate, p.id)
  const rows = compareItems(p.items, prev?.items)
  const hasPrev = prev !== undefined
  const wrong = mismatches(p)
  const diff = prev ? p.net - prev.net : 0
  const hasIncome = txs.some((t) => t.id === p.transactionId)
  const remove = (withIncome: boolean) => act(`${formatYearMonth(p.month)}分の${KIND_NAME[p.kind]}明細を削除しました`, () => repo.deletePayslip(p.id, withIncome))
  return (
    <>
      <div className="tile">
        <span className="m">手取り (差引支給額)、{formatMonthDay(p.payDate)}支給</span>
        <div className="huge n">{formatYen(p.net)}</div>
        {diff !== 0 && <span className={diff < 0 ? 'n down' : 'n up'}>前回より {formatSignedYen(diff)}</span>}
        <div className="facts">
          <div><small className="m">総支給額</small><b className="n">{formatYen(p.gross)}</b></div>
          <div><small className="m">控除合計</small><b className="n">{formatYen(p.deductions)}</b></div>
        </div>
        {wrong.map((c) => <p key={c.label} className="down">{c.label}が、計算と {formatYen(Math.abs(c.written - c.calculated))} 合いません</p>)}
      </div>
      {SECTIONS.map(([section, title]) => {
        const own = rows.filter((i) => i.section === section)
        const total = own.reduce((a, i) => a + i.value, 0)
        return own.length > 0 && (
          <div key={section} className="tile list">
            <div className="hd pf-title"><h3>{title}</h3>{isDeduction(section) && <span className="m n">計 {formatYen(total)}</span>}</div>
            {own.map((i) => {
              const text = hasPrev ? change(i) : null
              return (
                <div key={i.name} className="item">
                  <span>{i.name}</span>
                  <span className="r"><b className="n">{i.section === 'work' ? formatWork(i.value, i.unit!) : i.value < 0 ? `-${formatYen(-i.value)}` : formatYen(i.value)}</b>{text && <small className="n">{text}</small>}</span>
                </div>
              )
            })}
          </div>
        )
      })}
      <div className="pair-b">
        <button type="button" className="ghost" onClick={onEdit}>直す</button>
        <button type="button" className="ghost red" onClick={() => (hasIncome ? setRemoving(true) : void remove(false))}>削除する</button>
      </div>
      {removing && (
        <Sheet label="明細を削除" onClose={() => setRemoving(false)}>
          {(close) => (
            <>
              <h2>明細を削除</h2>
              <p className="m">この明細の手取り {formatYen(p.net)} は、収入としても記録しています。</p>
              <button type="button" className="ghost red" onClick={() => { close(); void remove(false) }}>明細だけを消し、収入は残す</button>
              <button type="button" className="ghost red" onClick={() => { close(); void remove(true) }}>明細と収入の両方を消す</button>
            </>
          )}
        </Sheet>
      )}
    </>
  )
}

/** 月ごとの手取りと控除、残業時間。押した月の値を上に出す */
function Trend() {
  const { payslips } = useData()
  const months = payslipTrend(payslips, TREND_MONTHS)
  const [picked, setPicked] = useState<string | null>(null)
  const at = months.find((m) => m.month === picked) ?? months.at(-1)!
  if (months.length < 2) return null
  const gross = Math.max(1, ...months.map((m) => m.gross))
  const time = Math.max(...months.map((m) => m.overtime))
  const label = (month: string) => `${Number(month.slice(5))}月`
  const bars = (name: string, text: (m: (typeof months)[number]) => string, bar: (m: (typeof months)[number]) => React.ReactNode) => (
    <div className="pay-bars" role="group" aria-label={name}>
      {months.map((m) => (
        <button key={m.month} type="button" aria-pressed={m === at} aria-label={`${formatYearMonth(m.month)} ${text(m)}`} title={text(m)} onClick={() => setPicked(m.month)}>
          <i>{bar(m)}</i>{label(m.month)}
        </button>
      ))}
    </div>
  )
  return (
    <div className="tile">
      <h3>給与の推移</h3>
      <p className="m">{formatYearMonth(at.month)}に支給 (賞与は含みません)</p>
      <div className="lgs pay-now">
        <span className="lg" style={{ '--c': 'var(--text)' }}>手取り <b className="n">{formatYen(at.net)}</b></span>
        <span className="lg" style={{ '--c': '#737a74' }}>控除 <b className="n">{formatYen(at.gross - at.net)}</b></span>
        <span>総支給 <b className="n">{formatYen(at.gross)}</b></span>
      </div>
      {bars('総支給の推移', (m) => `総支給 ${formatYen(m.gross)}、手取り ${formatYen(m.net)}`, (m) => (
        <><span className="ded" style={{ height: `${(Math.max(0, m.gross - m.net) / gross) * 100}%` }} /><span className="net" style={{ height: `${(Math.min(m.net, m.gross) / gross) * 100}%` }} /></>
      ))}
      {time > 0 && (
        <>
          <p className="pay-now">残業時間 <b className="n">{workText(at.overtime, 'time')}</b></p>
          {bars('残業時間の推移', (m) => `残業 ${workText(m.overtime, 'time')}`, (m) => <span className="ot" style={{ height: `${(m.overtime / time) * 100}%` }} />)}
        </>
      )}
    </div>
  )
}

function Years() {
  const { payslips, today } = useData()
  return (
    <>
      {payslipYears(payslips).map((y, n) => (
        <details key={y.year} className="tile" open={n === 0}>
          <summary>{y.year}年の合計 ({y.year === yearMonthOf(today).slice(0, 4) ? 'これまでに ' : ''}{y.count} 件、1〜12 月の支給分)</summary>
          {([['総支給', y.gross], ['手取り', y.net], ['社会保険料', y.social], ['所得税', y.incomeTax], ['住民税', y.residentTax]] as const).map(([name, v]) => (
            <div key={name} className="kv"><span>{name}</span><b className="n">{formatYen(v)}</b></div>
          ))}
        </details>
      ))}
    </>
  )
}
