import { useEffect, useMemo, useRef, useState } from 'react'
import { assetGroup, assetTrend, freeSavings, isActive, isAsset, isMethod, KIND_LABEL, monthsToGoal, percentages, totalAssets, type AssetGroup } from '../domain/accounts'
import { addMonths, daysUntil, formatMonthDay, formatYearMonth, isIsoDate, today, yearMonthOf } from '../domain/date'
import { balanceNow, formatSpan, payoff, planLoan, readRate } from '../domain/loans'
import { formatAmount, formatSignedYen, formatYen, readYen } from '../domain/money'
import type { Account, AccountKind, GoalIcon, Loan, SavingGoal } from '../domain/types'
import { sharing } from '../sync/client'
import { CsvImport } from './CsvImport'
import { Chips, Form, NumberField, Slider, TextField, yenText } from './fields'
import { useAccounts, useData, useRecentTransfers } from './hooks'
import { Badge, Icon, type IconName } from './icons'
import { Face, useDue, useMethods } from './method'
import { AddMethodSheet } from './MethodSheet'
import { repo } from './repo'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { act } from './toast'

export type MoneyTab = 'asset' | 'card' | 'goal' | 'loan'
const TABS = [['asset', '資産'], ['card', 'カード'], ['goal', '目標'], ['loan', '返済']] as const
const ADD_LABEL: Record<MoneyTab, string> = { asset: '資産を追加', card: '支払い方法を追加', goal: '目標を追加', loan: 'ローンを追加' }

interface Props {
  visible: boolean
  tab: MoneyTab
  onTab: (t: MoneyTab) => void
  onOpenMethod: (a: Account) => void
  onOpenPayslips: () => void
}

/** 見出しと切り替えは置いたままにし、中身だけを入れ替える */
export function MoneyScreen({ visible, tab, onTab, onOpenMethod, onOpenPayslips }: Props) {
  const [adding, setAdding] = useState(false)
  const add = () => setAdding(true)
  const done = () => setAdding(false)
  return (
    <section hidden={!visible}>
      <div className="hd top"><h2>お金</h2><button type="button" className="txt" aria-label={ADD_LABEL[tab]} onClick={add}>追加</button></div>
      <Segmented wide label="お金の種類" value={tab} options={TABS} onChange={onTab} />
      <div hidden={tab !== 'asset'}><Assets onAdd={add} onOpenLoans={() => onTab('loan')} />{sharing && <PayslipRow onOpen={onOpenPayslips} />}</div>
      <div hidden={tab !== 'card'}><Cards onAdd={add} onOpenMethod={onOpenMethod} /></div>
      <div hidden={tab !== 'goal'}><Goals onAdd={add} /></div>
      <div hidden={tab !== 'loan'}><Loans onAdd={add} /></div>
      {adding && tab === 'asset' && <AddAssetSheet onClose={done} />}
      {adding && tab === 'card' && <AddMethodSheet onClose={done} />}
      {adding && tab === 'goal' && <GoalSheet onClose={done} />}
      {adding && tab === 'loan' && <LoanSheet onClose={done} />}
    </section>
  )
}

const Empty = ({ text, action, onClick }: { text: string; action: string; onClick: () => void }) => (
  <div className="tile empty-tile"><b>{text}</b><button type="button" className="go" onClick={onClick}>{action}</button></div>
)

/** この端末の利用者の、直近の給与明細 */
function PayslipRow({ onOpen }: { onOpen: () => void }) {
  const p = useData().payslips[0]
  return (
    <div className="tile list">
      <button type="button" className="item" onClick={onOpen}>
        <Badge name="pay" color="#4fc272" />
        <span><b>給与明細</b><small>{p ? `${formatYearMonth(p.month)}分の手取り` : '内訳と残業時間を残す'}</small></span>
        {p && <span className="r"><b className="n">{formatYen(p.net)}</b></span>}
      </button>
    </div>
  )
}

/* ---- 資産 ---- */

const GROUP_COLOR: Record<AssetGroup, string> = { 貯金: '#4fc272', 'NISA・証券': '#6fb7ff', 持ち株会: '#b79cff', そのほか: '#ffc83d' }
const GROUPS = Object.keys(GROUP_COLOR) as AssetGroup[]
const KIND_ICON: Partial<Record<AccountKind, IconName>> = { bank: 'bank', securities: 'chart', stock: 'team', emoney: 'wallet', cash: 'pay', other: 'bag' }
const TREND_MONTHS = 6

function Assets({ onAdd, onOpenLoans }: { onAdd: () => void; onOpenLoans: () => void }) {
  const { accounts, balances, loans, today: now } = useData()
  const [open, setOpen] = useState<Account | null>(null)
  // 残高のない現金や残高型は、資産として登録したものではないので出さない
  const assets = accounts.filter((a) => isAsset(a) && isActive(a) && (!isMethod(a) || balances.has(a.id)))
  const debt = loans.reduce((sum, l) => sum + balanceNow(l, now), 0)
  const groups = GROUPS.map((name) => ({ name, amount: assets.reduce((sum, a) => sum + (assetGroup(a) === name ? (balances.get(a.id)?.amount ?? 0) : 0), 0) })).filter((g) => g.amount > 0)
  const shares = percentages(groups.map((g) => g.amount))
  const debtRow = debt > 0 && (
    <button type="button" className="item debt" onClick={onOpenLoans}><span className="m">ローンの残り (資産には含めません)</span><b className="n">{formatYen(debt)}</b></button>
  )
  return (
    <>
      {assets.length === 0 ? (
        <>
          <Empty text="資産はまだありません" action="資産を追加する" onClick={onAdd} />
          {debtRow && <div className="tile">{debtRow}</div>}
        </>
      ) : (
        <>
          <div className="tile"><Trend />{debtRow}</div>
          {groups.length > 0 && (
            <div className="tile">
              <h3>内訳</h3>
              <div className="split" aria-hidden="true">{groups.map((g) => <i key={g.name} style={{ flexGrow: g.amount, background: GROUP_COLOR[g.name] }} />)}</div>
              <div className="lgs">{groups.map((g, i) => <span key={g.name} className="lg" style={{ '--c': GROUP_COLOR[g.name] }}>{g.name} {shares[i]}%</span>)}</div>
            </div>
          )}
          <div className="tile list">{assets.map((a) => <AssetRow key={a.id} account={a} onOpen={() => setOpen(a)} />)}</div>
        </>
      )}
      <Transfers />
      {open && <Sheet label={open.name} onClose={() => setOpen(null)}>{(close) => <AssetForm account={open} kind={open.kind} close={close} />}</Sheet>}
    </>
  )
}

function AssetRow({ account: a, onOpen }: { account: Account; onOpen: () => void }) {
  const { balances, today: now } = useData()
  const b = balances.get(a.id)
  const gain = b && a.principal ? b.amount - a.principal : null
  const ago = b ? daysUntil(b.asOf, now) : 0
  return (
    <button type="button" className="item" onClick={onOpen}>
      <Badge name={KIND_ICON[a.kind] ?? 'bag'} color={GROUP_COLOR[assetGroup(a)]} />
      <span><b>{a.name}</b><small>{KIND_LABEL[a.kind]}{b && `、${ago === 0 ? '今日' : formatMonthDay(b.asOf)}に確認`}</small></span>
      <span className="r">
        <b className="n">{b ? formatAmount(b.amount) : '未入力'}</b>
        {gain !== null && <small className={gain < 0 ? 'n down' : 'n up'}>{gain < 0 ? '評価損' : '評価益'} {formatYen(Math.abs(gain))}</small>}
      </span>
    </button>
  )
}

/** 6 か月の推移。なぞった月の金額を上に出す */
function Trend() {
  const { accounts, balances, snapshots, txs, transfers, today: now } = useData()
  const { points, change } = useMemo(() => assetTrend(now, TREND_MONTHS, accounts, snapshots, txs, transfers), [now, accounts, snapshots, txs, transfers])
  const total = totalAssets(accounts, balances)
  const shown = points.flatMap((p, i) => (p.total === null ? [] : [{ ...p, total: i === TREND_MONTHS - 1 ? total : p.total, i }]))
  const [picked, setPicked] = useState<string | null>(null)
  const at = shown.find((p) => p.month === picked) ?? shown.at(-1)
  const isNow = !at || at.i === TREND_MONTHS - 1
  const values = shown.map((p) => p.total)
  const lo = Math.min(...values)
  const range = Math.max(...values) - lo || 1
  const x = (i: number) => 8 + i * 60.8
  const y = (v: number) => 100 - ((v - lo) / range) * 82
  const line = shown.map((p, k) => (k ? `C${x(p.i) - 30} ${y(shown[k - 1].total)} ${x(p.i) - 30} ${y(p.total)} ${x(p.i)} ${y(p.total)}` : `M${x(p.i)} ${y(p.total)}`)).join('')
  const scrub = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.type === 'pointermove' && e.pointerType === 'mouse' && !e.buttons) return
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round((((e.clientX - box.left) / box.width) * 320 - 8) / 60.8)
    const near = [...shown].sort((a, b) => Math.abs(a.i - i) - Math.abs(b.i - i))[0]
    if (near) setPicked(near.month)
  }
  return (
    <>
      <span className="m">{isNow ? '資産の合計' : `${Number(at.month.slice(5))}月末の資産`}</span>
      <div className="huge n">{formatAmount(isNow ? total : at.total)}</div>
      {isNow && change !== null && <span className={change < 0 ? 'n down' : 'n up'}>先月末より {formatSignedYen(change)}</span>}
      {shown.length > 1 ? (
        <svg className="chart" viewBox="0 0 320 136" role="img" aria-label={`資産の推移。${shown.map((p) => `${Number(p.month.slice(5))}月 ${formatAmount(p.total)}`).join('、')}`} onPointerDown={scrub} onPointerMove={scrub}>
          <defs><linearGradient id="trend" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#86e8a4" stopOpacity=".45" /><stop offset="1" stopColor="#86e8a4" stopOpacity="0" /></linearGradient></defs>
          <path d={`${line}L${x(shown.at(-1)!.i)} 112L${x(shown[0].i)} 112Z`} fill="url(#trend)" />
          <path d={line} fill="none" stroke="#86e8a4" strokeWidth="3.5" strokeLinecap="round" />
          <line x1={x(at!.i)} x2={x(at!.i)} y1="6" y2="112" stroke="#fff" strokeOpacity=".35" />
          <circle cx={x(at!.i)} cy={y(at!.total)} r="7" fill="#fff" stroke="#2f8a4a" strokeWidth="4" />
          {points.map((p, i) => <text key={p.month} x={x(i)} y="132" textAnchor={i === 0 ? 'start' : i === TREND_MONTHS - 1 ? 'end' : 'middle'}>{Number(p.month.slice(5))}月</text>)}
        </svg>
      ) : <p className="m">推移のグラフは、2 か月分の金額がそろうと表示します。</p>}
    </>
  )
}

const NEW_ASSETS: ReadonlyArray<readonly [string, AccountKind, string, string]> = [
  ['銀行の貯金', 'bank', '', '#1f7d55'], ['NISA', 'securities', 'NISA', '#22699f'], ['持ち株会', 'stock', '持ち株会', '#6f45bd'], ['そのほか', 'other', '', '#80600f'],
]

function AddAssetSheet({ onClose }: { onClose: () => void }) {
  const [pick, setPick] = useState<(typeof NEW_ASSETS)[number] | null>(null)
  return (
    <Sheet label="資産を追加" onClose={onClose}>
      {(close) => pick ? <AssetForm kind={pick[1]} name={pick[2]} close={close} /> : (
        <>
          <h2>資産を追加</h2>
          <div className="kinds">{NEW_ASSETS.map((k) => <button key={k[0]} type="button" style={{ background: k[3] }} onClick={() => setPick(k)}>{k[0]}</button>)}</div>
        </>
      )}
    </Sheet>
  )
}

function AssetForm({ account, kind, name: initial = '', close }: { account?: Account; kind: AccountKind; name?: string; close: () => void }) {
  const { balances } = useData()
  // 取り込みのあとも、開いた時点の内容を基準にする
  const [before] = useState(() => account && balances.get(account.id)?.amount)
  const live = useAccounts().find((a) => a.id === account?.id)
  const [name, setName] = useState(account?.name ?? initial)
  const [value, setValue] = useState(yenText(before))
  const [cost, setCost] = useState(yenText(account?.principal))
  const [depositing, setDepositing] = useState(false)
  const valued = kind === 'securities' || kind === 'stock' || kind === 'other'
  const signed = kind === 'bank'
  const amount = readYen(value, signed)
  const principal = cost.trim() === '' ? 0 : readYen(cost)
  const error = !name.trim() ? '名前を入れてください。'
    : value.trim() === '' && !account ? '金額を入れてください。'
    : value.trim() !== '' && amount === null ? `金額は ${signed ? '' : '0〜'}9,999,999,999 円までの整数で入れてください。`
    : principal === null ? '投じた金額を数字で入れてください。' : null
  const save = () => {
    close()
    void act(`${name.trim()} ${account ? 'を更新しました' : 'を追加しました'}`, async () => {
      const id = await repo.saveAccount({ id: account?.id, kind, name: name.trim(), ...(valued && { principal: principal || undefined }) })
      // 評価額は、同じ額でも確認した日として残す
      if (amount !== null && (valued || amount !== before)) await repo.saveBalance(id, today(), amount)
    })
  }
  if (account && depositing) return <DepositForm account={account} close={close} />
  return (
    <>
      <Form title={account?.name ?? '資産を追加'} error={error} action={account ? '保存する' : '追加する'} onSave={save}>
        <TextField label="名前" value={name} onChange={setName} />
        <NumberField label={valued ? '今の評価額 (円)' : '今の残高 (円)'} value={value} onChange={setValue} />
        {valued && <NumberField label="投じた金額 (円、なくても可)" value={cost} onChange={setCost} />}
      </Form>
      {account && (
        <>
          {kind === 'bank' && <button type="button" className="ghost" onClick={() => setDepositing(true)}>この口座への入金を記録する</button>}
          {(kind === 'bank' || kind === 'emoney') && <CsvImport account={live ?? account} />}
          {!isMethod(account) && (
            <button type="button" className="ghost red" onClick={() => { close(); void act(`${account.name} を外しました`, () => repo.deleteAccount(account.id)) }}>一覧から外す</button>
          )}
        </>
      )}
      {kind === 'bank' && <p className="m center">口座番号、ID、パスワードは入力しないでください。</p>}
    </>
  )
}

const OUTSIDE = ''

/** 自分のほかの口座や、家族の口座からの入金。収入にも支出にも数えない */
function DepositForm({ account, close }: { account: Account; close: () => void }) {
  const banks = useAccounts().filter((a) => a.kind === 'bank' && a.id !== account.id)
  const [from, setFrom] = useState(banks[0]?.id ?? OUTSIDE)
  const [text, setText] = useState('')
  const [date, setDate] = useState(today())
  const amount = readYen(text)
  const error = !amount ? '金額は 1 円以上の整数で入れてください。' : !isIsoDate(date) || date > today() ? '今日までの日付を選んでください。' : null
  return (
    <Form
      title={`${account.name}への入金`} action="記録する" error={error}
      onSave={() => { close(); void act(`${account.name} への入金 ${formatYen(amount!)} を記録しました`, () => repo.addDeposit(from || null, account.id, date, amount!)) }}
    >
      <p className="m">口座の間でお金を移した記録です。収入にも支出にも数えません。</p>
      <NumberField label="金額 (円)" value={text} onChange={setText} />
      <Chips label="どこから" options={[...banks.map((a) => [a.id, a.name] as const), [OUTSIDE, '家族の口座、現金など'] as const]} value={from} onPick={setFrom} />
      <label className="lab">入金した日<input type="date" className="field pick" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
    </Form>
  )
}

function Transfers() {
  const accounts = useAccounts()
  const transfers = useRecentTransfers()
  if (transfers.length === 0) return null
  const name = (id: string | null) => (id === null ? '現金・その他' : (accounts.find((a) => a.id === id)?.name ?? '外した口座'))
  return (
    <details className="tile">
      <summary>収支に含めない振替 (直近 90 日、{transfers.length} 件)</summary>
      {transfers.map((t) => (
        <div key={t.id} className="item">
          <span><b>{name(t.fromAccountId)} → {name(t.toAccountId)}</b><small>{formatMonthDay(t.date)} {t.memo}</small></span>
          <span className="r"><b className="n">{formatYen(t.amount)}</b><button type="button" className="txt" onClick={() => act('振替を取り消しました', () => repo.undoTransfer(t.id))}>{t.sourceAccountId === 'manual' ? '消す' : '確認待ちに戻す'}</button></span>
        </div>
      ))}
    </details>
  )
}

/* ---- カード ---- */

const STEP = 58
const OPEN_GAP = 128
const FACE_HEIGHT = 184

function Cards({ onAdd, onOpenMethod }: { onAdd: () => void; onOpenMethod: (a: Account) => void }) {
  const accounts = useAccounts()
  const methods = useMethods()
  const [openId, setOpenId] = useState<string | null>(null)
  const open = Math.max(0, methods.findIndex((a) => a.id === openId))
  const ended = accounts.filter((a) => isMethod(a) && !isActive(a))
  const top = (i: number) => i * STEP + (i > open ? OPEN_GAP : 0)
  return (
    <>
      {methods.length === 0 ? <Empty text="支払い方法はまだありません" action="支払い方法を追加する" onClick={onAdd} /> : (
        <div className="wal" style={{ height: top(methods.length - 1) + FACE_HEIGHT }}>
          {methods.map((a, i) => (
            <Face key={a.id} account={a} pressed={i === open} style={{ translate: `0 ${top(i)}px` }} onClick={() => (i === open ? onOpenMethod(a) : setOpenId(a.id))} />
          ))}
        </div>
      )}
      <Dues />
      {ended.length > 0 && (
        <details className="tile">
          <summary>終了した支払い方法 ({ended.length} 件)</summary>
          {ended.map((a) => (
            <div key={a.id} className="item">
              <span><b>{a.name}</b><small>{KIND_LABEL[a.kind]}、{a.endedOn}に終了</small></span>
              <button type="button" className="txt" onClick={() => act(`${a.name} を戻しました`, () => repo.saveAccount({ id: a.id, kind: a.kind, name: a.name, endedOn: undefined }))}>また使う</button>
            </div>
          ))}
        </details>
      )}
    </>
  )
}

/** 口座ごとに、次の引き落としの合計と残る額を出す */
function Dues() {
  const { accounts, balances } = useData()
  const dueOf = useDue()
  const banks = accounts.filter((a) => a.kind === 'bank')
  return (
    <div className="tile">
      <h3>口座の残高と引き落とし</h3>
      {banks.length === 0 && <p className="m">銀行の貯金を「資産」で追加すると、引き落とし後の残りを表示します。</p>}
      {banks.map((bank) => {
        const amount = balances.get(bank.id)?.amount
        const dues = accounts.flatMap((a) => { const d = a.kind === 'card' && a.linkedAccountId === bank.id ? dueOf(a) : null; return d && d.amount > 0 ? [{ ...d, id: a.id, name: a.name }] : [] })
        const due = dues.reduce((sum, d) => sum + d.amount, 0)
        const rest = (amount ?? 0) - due
        const full = Math.max(amount ?? 0, due, 1)
        return (
          <div key={bank.id} className="bank">
            <div className="hd"><strong>{bank.name}</strong><b className="n">{amount === undefined ? '残高は未入力' : formatAmount(amount)}</b></div>
            {amount !== undefined && <div className="track" aria-hidden="true"><i style={{ width: `${(Math.max(0, rest) / full) * 100}%`, background: '#4fc272' }} /><i className="due" style={{ width: `${(due / full) * 100}%` }} /></div>}
            {amount !== undefined && rest < 0 && due > 0 && <p className="err">引き落としに {formatYen(-rest)} 足りません</p>}
            <div className="lgs">
              {amount !== undefined && rest >= 0 && <span className="lg" style={{ '--c': '#4fc272' }}>残る {formatYen(rest)}</span>}
              {dues.map((d) => <span key={d.id} className="lg" style={{ '--c': '#ff7a66' }}>{formatMonthDay(d.date)} {d.name} {formatYen(d.amount)}</span>)}
              {dues.length === 0 && <span className="m">引き落としの予定なし</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/* ---- 目標 ---- */

const GOAL_LOOK: Record<GoalIcon, { name: string; top: string; bottom: string }> = {
  car: { name: '車', top: '#2a6fb8', bottom: '#173f78' },
  cat: { name: '猫', top: '#ad5419', bottom: '#6e2f10' },
  trip: { name: '旅行', top: '#1f7a4b', bottom: '#0f452d' },
  home: { name: '家', top: '#7450c4', bottom: '#3e2a7c' },
}
const OTHER_LOOK = { name: 'そのほか', top: '#56616a', bottom: '#333a40' }
/** 全部たまっても、文字の上に水面の波が見えるように少し空ける */
const FULL = 88

function Tank({ goal }: { goal: SavingGoal }) {
  const now = yearMonthOf(useData().today)
  const look = goal.icon ? GOAL_LOOK[goal.icon] : OTHER_LOOK
  const ratio = Math.min(1, goal.currentAmount / goal.targetAmount)
  const months = monthsToGoal(goal)
  return (
    <>
      <span className="w" style={{ height: `${ratio * FULL}%`, background: `linear-gradient(180deg, ${look.top}, ${look.bottom})` }}>
        <svg viewBox="0 0 400 12" preserveAspectRatio="none" aria-hidden="true"><path fill={look.top} d="M0 12V6q25-10 50 0t50 0 50 0 50 0 50 0 50 0 50 0 50 0V12z" /></svg>
      </span>
      <span className="tank-top"><span className="ico"><Icon name={goal.icon ?? 'bag'} /></span><b className="pc n">{Math.floor(ratio * 100)}%</b></span>
      <span className="foot">
        <b>{goal.name}</b>
        <span className="n">{formatYen(goal.currentAmount)}</span>
        <small className="n">目標 {formatYen(goal.targetAmount)}</small>
        <small>{months === 0 ? '達成しました' : months === null ? '積み立ては未設定' : `${formatYearMonth(addMonths(now, months))}に達成`}</small>
      </span>
    </>
  )
}

function Goals({ onAdd }: { onAdd: () => void }) {
  const { accounts, balances, goals } = useData()
  const [open, setOpen] = useState<SavingGoal | null>(null)
  const free = freeSavings(accounts, balances, goals)
  return (
    <>
      <div className="tile">
        <span className="m">{free < 0 ? '割り当てに足りない貯金' : 'まだ割り当てていない貯金'}</span>
        <div className={free < 0 ? 'huge n down' : 'huge n'}>{formatYen(Math.abs(free))}</div>
        <span className="m">{free < 0 ? '割り当てが口座の貯金を超えています。目標を押して減らすか、口座の金額を確かめてください。' : '口座の貯金を、目的ごとに分けて数えます。お金は動きません。'}</span>
      </div>
      {goals.length === 0 ? <Empty text="目標はまだありません" action="目標を追加する" onClick={onAdd} /> : (
        <div className="goals">{goals.map((g) => <button key={g.id} type="button" className="tank" onClick={() => setOpen(g)}><Tank goal={g} /></button>)}</div>
      )}
      {open && <GoalSheet goal={open} onClose={() => setOpen(null)} />}
    </>
  )
}

const MONTHLY_MAX = 200_000
const ALLOT = 10_000

function GoalSheet({ goal, onClose }: { goal?: SavingGoal; onClose: () => void }) {
  const { accounts, balances, goals } = useData()
  const [icon, setIcon] = useState<GoalIcon | 'other' | null>(goal ? (goal.icon ?? 'other') : null)
  const [name, setName] = useState(goal?.name ?? '')
  const [target, setTarget] = useState(yenText(goal?.targetAmount))
  const [current, setCurrent] = useState(yenText(goal?.currentAmount ?? 0))
  const [monthly, setMonthly] = useState(goal?.monthlyAmount ?? (goal ? 0 : 10_000))
  const targetAmount = readYen(target)
  const currentAmount = current.trim() === '' ? 0 : readYen(current)
  const kept = goal?.currentAmount ?? 0
  const free = Math.max(0, freeSavings(accounts, balances, goals) + kept)
  const over = currentAmount !== null && currentAmount > free && currentAmount > kept
  const error = !name.trim() ? '名前を入れてください。'
    : !targetAmount ? '目標の金額を 1 円以上の整数で入れてください。'
    : currentAmount === null ? '割り当てる貯金を 0 以上の整数で入れてください。'
    : over ? `割り当てられる貯金は ${formatYen(free)} までです。` : null
  const room = Math.max(0, Math.min(free, targetAmount ?? 0) - (currentAmount ?? 0))
  const plus = Math.min(ALLOT, room)
  const minus = Math.min(ALLOT, currentAmount ?? 0)
  const label = goal ? `${goal.name}の目標` : '目標を追加'
  return (
    <Sheet label={label} onClose={onClose}>
      {(close) =>
        icon === null ? (
          <>
            <h2>目標を追加</h2>
            <div className="kinds">
              {[...(Object.entries(GOAL_LOOK) as Array<[GoalIcon, typeof OTHER_LOOK]>), ['other', OTHER_LOOK] as const].map(([id, k]) => (
                <button key={id} type="button" style={{ background: `linear-gradient(135deg, ${k.bottom}, ${k.top})` }} onClick={() => { setIcon(id); if (id !== 'other') setName(k.name) }}>{k.name}</button>
              ))}
            </div>
          </>
        ) : (
          <Form
            title={label} error={error} action={goal ? '保存する' : '追加する'}
            onSave={() => {
              close()
              void act(`${name.trim()} ${goal ? 'を更新しました' : 'を追加しました'}`, () =>
                repo.saveGoal({ id: goal?.id, name: name.trim(), targetAmount: targetAmount!, currentAmount: currentAmount!, monthlyAmount: monthly, icon: icon === 'other' ? undefined : icon }))
            }}
            more={goal && <button type="button" className="ghost red" onClick={() => { close(); void act(`${goal.name} をやめました`, () => repo.deleteGoal(goal.id)) }}>この目標をやめる</button>}
          >
            <TextField label="名前" value={name} onChange={setName} />
            <NumberField label="目標の金額 (円)" value={target} onChange={setTarget} />
            <NumberField label="割り当てる貯金 (円)" value={current} onChange={setCurrent} />
            <div className="pair-b">
              <button type="button" className="ghost" disabled={!minus} onClick={() => setCurrent(yenText(currentAmount! - minus))}>{formatYen(minus || ALLOT)} 戻す</button>
              <button type="button" className="ghost" disabled={!plus} onClick={() => setCurrent(yenText((currentAmount ?? 0) + plus))}>{formatYen(plus || ALLOT)} 入れる</button>
            </div>
            <p className="m center">割り当てられる貯金は {formatYen(free)} です</p>
            <Slider label="毎月の積み立て" value={monthly} max={Math.max(MONTHLY_MAX, goal?.monthlyAmount ?? 0)} step={1000} onChange={setMonthly} />
          </Form>
        )
      }
    </Sheet>
  )
}

/* ---- 返済 ---- */

function Loans({ onAdd }: { onAdd: () => void }) {
  const { loans } = useData()
  const [picked, setPicked] = useState<string | null>(null)
  const loan = loans.find((l) => l.id === picked) ?? loans[0]
  // 追加したローンを、続けて見られるようにする
  const count = useRef(loans.length)
  useEffect(() => {
    if (loans.length > count.current) setPicked(loans.at(-1)!.id)
    count.current = loans.length
  }, [loans])
  if (!loan) return <Empty text="ローンはまだありません" action="ローンを追加する" onClick={onAdd} />
  return (
    <>
      {loans.length > 1 && <Segmented wide label="ローン" value={loan.id} options={loans.map((l) => [l.id, l.name] as const)} onChange={setPicked} />}
      <LoanPlan key={loan.id} loan={loan} />
    </>
  )
}

const SAVE_DELAY = 400
const monthsText = (months: readonly number[]) => [...months].sort((a, b) => a - b).map((m) => `${m}月`).join('・')

function LoanPlan({ loan }: { loan: Loan }) {
  const { accounts, balances, goals, today: now } = useData()
  const [editing, setEditing] = useState(false)
  const [plan, setPlan] = useState({ extraMonthly: loan.extraMonthly, lumpSum: loan.lumpSum })

  // つまみを動かしている間は画面だけを更新し、止まってから保存する
  const pending = useRef<(() => void) | null>(null)
  const change = (next: typeof plan) => {
    setPlan(next)
    pending.current = () => { void repo.saveLoan({ ...loan, ...next }) }
  }
  useEffect(() => {
    const flush = () => {
      pending.current?.()
      pending.current = null
    }
    const timer = setTimeout(flush, SAVE_DELAY)
    return () => clearTimeout(timer)
  }, [plan])
  useEffect(() => () => pending.current?.(), [])
  // 取り消しや、ほかの端末での変更を反映する
  useEffect(() => {
    if (!pending.current) setPlan({ extraMonthly: loan.extraMonthly, lumpSum: loan.lumpSum })
  }, [loan])

  const result = planLoan({ ...loan, ...plan }, now)
  const free = Math.max(0, freeSavings(accounts, balances, goals))
  const balance = balanceNow(loan, now)
  const extraMax = Math.max(30_000, plan.extraMonthly, Math.round((loan.monthlyPayment * 1.5) / 10_000) * 10_000)
  const lumpMax = Math.max(Math.min(balance, 5_000_000), Math.min(balance, plan.lumpSum))
  return (
    <>
      <div className="tile">
        <button type="button" className="item loan-head" onClick={() => setEditing(true)}>
          <span><span className="m">{loan.name}の残り</span><b className="n balance">{formatYen(balance)}</b></span>
          <span className="r"><small className="n">年 {loan.rateMilli / 1000}%、毎月 {formatYen(loan.monthlyPayment)}</small><b className="edit">条件を変える</b></span>
        </button>
        {loan.bonus && <p className="m bonus">ボーナス返済 {monthsText(loan.bonus.months)}に <span className="n">{formatYen(loan.bonus.amount)}</span> を上乗せ</p>}
        {result ? (
          <>
            <div className="facts">
              <div><span className="m">完済</span><b>{result.plan.months ? formatYearMonth(result.plan.finishesIn) : '今すぐ'}</b><small className={result.monthsSaved > 0 ? 'up' : 'm'}>{result.monthsSaved > 0 ? `${formatSpan(result.monthsSaved)}早い` : '今のまま'}</small></div>
              <div><span className="m">これから払う利息</span><b className="n">{formatYen(result.plan.interest)}</b><small className={result.interestSaved > 0 ? 'n up' : 'm'}>{result.interestSaved > 0 ? `${formatYen(result.interestSaved)} 減る` : '今のまま'}</small></div>
            </div>
            {plan.lumpSum > free && <p className="err">まとめて返す額が、割り当てていない貯金 {formatYen(free)} を超えています。</p>}
            {balance > 0 && <LoanChart base={result.base.points} plan={result.plan.points} end={formatYearMonth(result.base.finishesIn)} planEnd={formatYearMonth(result.plan.finishesIn)} />}
            {balance > 0 && (
              <>
                <Slider label="毎月の追加" value={plan.extraMonthly} max={extraMax} step={1000} onChange={(extraMonthly) => change({ ...plan, extraMonthly })} />
                <Slider label="すぐにまとめて返す" value={Math.min(plan.lumpSum, lumpMax)} max={lumpMax} step={10_000} onChange={(lumpSum) => change({ ...plan, lumpSum })} />
              </>
            )}
          </>
        ) : <p className="err">今の条件では、50 年以内に終わりません。</p>}
      </div>
      <div className="tile">
        <div className="lgs"><span className="lg" style={{ '--c': '#ffc83d' }}>繰り上げた場合</span><span className="lg" style={{ '--c': '#c3c8c2' }}>今のまま</span></div>
        <p className="m">期間を短くする方式の概算です。手数料、金利の変更、住宅ローン控除は含みません。残りは {formatMonthDay(loan.balanceOn)}に入力した額から、毎月の返済を引いて出しています。</p>
      </div>
      {editing && <LoanSheet loan={{ ...loan, ...plan }} onClose={() => setEditing(false)} />}
    </>
  )
}

function LoanChart({ base, plan, end, planEnd }: { base: number[]; plan: number[]; end: string; planEnd: string }) {
  const x = (i: number) => (i / (base.length - 1)) * 312
  const y = (v: number) => 8 + (1 - v / base[0]) * 92
  const line = (points: number[]) => points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  return (
    <svg className="chart" viewBox="0 0 320 126" role="img" aria-label={`今のままなら${end}、繰り上げると${planEnd}に完済`}>
      <defs><linearGradient id="loan" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ffc83d" stopOpacity=".5" /><stop offset="1" stopColor="#ffc83d" stopOpacity="0" /></linearGradient></defs>
      <path d={`${line(plan)}L0 100Z`} fill="url(#loan)" />
      <path d={line(base)} fill="none" stroke="#c3c8c2" strokeWidth="2" strokeDasharray="4 5" />
      <path d={line(plan)} fill="none" stroke="#ffc83d" strokeWidth="4" strokeLinecap="round" />
      <circle cx={x(plan.length - 1)} cy="100" r="7" fill="#ffc83d" stroke="#1a1d1b" strokeWidth="3" />
      <circle cx="312" cy="100" r="4" fill="#c3c8c2" />
      <text x="0" y="122">今</text>
      <text x="320" y="122" textAnchor="end">{end}</text>
    </svg>
  )
}

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => [i + 1, `${i + 1}月`] as const)

function LoanSheet({ loan, onClose }: { loan?: Loan; onClose: () => void }) {
  const { today: now } = useData()
  const [name, setName] = useState(loan?.name ?? '')
  const [balanceText, setBalance] = useState(loan ? yenText(balanceNow(loan, now)) : '')
  const [rateText, setRate] = useState(loan ? String(loan.rateMilli / 1000) : '')
  const [monthlyText, setMonthly] = useState(yenText(loan?.monthlyPayment))
  const [hasBonus, setHasBonus] = useState(loan?.bonus != null)
  const [bonusText, setBonus] = useState(yenText(loan?.bonus?.amount))
  const [months, setMonths] = useState<number[]>(loan?.bonus?.months ?? [6, 12])
  const balance = readYen(balanceText)
  const rateMilli = readRate(rateText)
  const monthlyPayment = readYen(monthlyText)
  const bonusAmount = readYen(bonusText)
  const bonus = hasBonus && bonusAmount && months.length > 0 ? { amount: bonusAmount, months: [...months].sort((a, b) => a - b) } : null
  const error = !name.trim() ? '名前を入れてください。'
    : balance === null || (!loan && balance === 0) ? '残りの金額を整数で入れてください。'
    : rateMilli === null ? '金利は 0〜20 の数字で入れてください。'
    : !monthlyPayment ? '毎月の返済を 1 円以上の整数で入れてください。'
    : hasBonus && !bonusAmount ? 'ボーナス月に上乗せする額を入れてください。'
    : hasBonus && months.length === 0 ? 'ボーナス返済の月を選んでください。'
    : !payoff(balance, yearMonthOf(now), { rateMilli, monthlyPayment, bonus }) ? '返済の額が少なく、50 年以内に終わりません。' : null
  const label = loan ? 'ローンの条件' : 'ローンを追加'
  return (
    <Sheet label={label} onClose={onClose}>
      {(close) => (
        <Form
          title={label} error={error} action={loan ? '保存する' : '追加する'}
          onSave={() => {
            close()
            void act(`${name.trim()} ${loan ? 'を更新しました' : 'を追加しました'}`, () =>
              repo.saveLoan({
                id: loan?.id, name: name.trim(), balance: balance!, balanceOn: now, rateMilli: rateMilli!, monthlyPayment: monthlyPayment!, bonus,
                extraMonthly: loan?.extraMonthly ?? 0, lumpSum: Math.min(loan?.lumpSum ?? 0, balance!),
              }))
          }}
          more={loan && <button type="button" className="ghost red" onClick={() => { close(); void act(`${loan.name} を外しました`, () => repo.deleteLoan(loan.id)) }}>一覧から外す</button>}
        >
          <TextField label="名前" value={name} onChange={setName} />
          <NumberField label="今の残り (円)" value={balanceText} onChange={setBalance} />
          <div className="pair-f">
            <NumberField decimal label="金利 (年 %)" value={rateText} onChange={setRate} />
            <NumberField label="毎月の返済 (円)" value={monthlyText} onChange={setMonthly} />
          </div>
          <Chips label="ボーナス返済" options={[['off', 'なし'], ['on', 'あり']] as const} value={hasBonus ? 'on' : 'off'} onPick={(v) => setHasBonus(v === 'on')} />
          {hasBonus && (
            <>
              <NumberField label="ボーナス月に上乗せする額 (1 回、円)" value={bonusText} onChange={setBonus} />
              <Chips label="ボーナス返済の月" options={MONTH_OPTIONS} value={months} onPick={(m) => setMonths((v) => (v.includes(m) ? v.filter((x) => x !== m) : [...v, m]))} />
            </>
          )}
        </Form>
      )}
    </Sheet>
  )
}
