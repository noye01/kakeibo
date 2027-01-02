import { useState } from 'react'
import { holdsBalance, isActive, isMethod, KIND_LABEL } from '../domain/accounts'
import { DEFAULT_CARD, formatDay } from '../domain/cards'
import { formatMonthDay, today } from '../domain/date'
import { formatYen, readYen } from '../domain/money'
import type { Account, AccountKind, CardSettings } from '../domain/types'
import { CsvImport } from './CsvImport'
import { FaceForm } from './FaceForm'
import { Chips, Form, NumberField, Select, TextField, yenText } from './fields'
import { useAccounts, useData, useRecurringRules } from './hooks'
import { Badge } from './icons'
import { Face, useDue } from './method'
import { PreparedMethods } from './PreparedMethods'
import { repo } from './repo'
import { Sheet } from './Sheet'
import { act } from './toast'

interface NewKind {
  title: string
  kind: AccountKind
  countOnCharge?: boolean
}
const NEW_KINDS: readonly NewKind[] = [
  { title: 'クレジット', kind: 'card' },
  { title: 'デビット', kind: 'debit' },
  { title: 'コード決済', kind: 'emoney' },
  { title: '交通系 IC', kind: 'emoney', countOnCharge: true },
  { title: 'タッチ決済', kind: 'touch' },
  { title: '現金', kind: 'cash' },
]

const LINK_LABEL: Partial<Record<AccountKind, string>> = { card: '引き落とし口座', debit: '引き落とし口座', emoney: 'チャージ元', touch: '元のカードか口座' }
/** 結び付け先に選べる種類 */
const LINK_TO: Partial<Record<AccountKind, readonly AccountKind[]>> = {
  card: ['bank'], debit: ['bank'], emoney: ['bank', 'card', 'debit'], touch: ['bank', 'card', 'debit', 'emoney'],
}

/** 種類を選び、名前と結び付け先を決める */
export function AddMethodSheet({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<NewKind | null>(null)
  return (
    <Sheet label="支払い方法を追加" onClose={onClose}>
      {(close) =>
        kind ? <MethodForm kind={kind} close={close} /> : (
          <>
            <h2>支払い方法を追加</h2>
            <div className="kinds">
              {NEW_KINDS.map((k) => <button key={k.title} type="button" onClick={() => setKind(k)}>{k.title}</button>)}
            </div>
            <PreparedMethods onAdd={close} />
          </>
        )
      }
    </Sheet>
  )
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
const OFFSETS = [[0, '同じ月'], [1, '翌月'], [2, '翌々月']] as const
const dayOptions = [<option key={0} value="">あとで決める</option>, ...DAYS.map((d) => <option key={d} value={d}>{formatDay(d)}</option>)]

function MethodForm({ account, kind, close }: { account?: Account; kind: NewKind; close: () => void }) {
  const { balances } = useData()
  const accounts = useAccounts()
  const [name, setName] = useState(account?.name ?? '')
  const [link, setLink] = useState(account?.linkedAccountId ?? '')
  const [card, setCard] = useState<CardSettings>(account?.card ?? DEFAULT_CARD)
  const [onCharge, setOnCharge] = useState(account?.countOnCharge ?? kind.countOnCharge ?? false)
  const before = account && balances.get(account.id)?.amount
  const [balance, setBalance] = useState(yenText(before))
  const kinds = LINK_TO[kind.kind]
  const targets = accounts.filter((a) => a.id !== account?.id && kinds?.includes(a.kind) && (isActive(a) || a.id === link))
  const hasBalance = (kind.kind === 'emoney' && !onCharge) || kind.kind === 'cash'
  const amount = readYen(balance)
  const error = !name.trim() ? '名前を入れてください。' : hasBalance && balance.trim() && amount === null ? '残高は 0 以上の整数で入れてください。' : null
  const day = (v: string) => (v === '' ? null : Number(v))

  const save = () => {
    close()
    void act(`${name.trim()} ${account ? 'を更新しました' : 'を追加しました'}`, async () => {
      const id = await repo.saveAccount({
        id: account?.id, kind: kind.kind, name: name.trim(),
        linkedAccountId: targets.some((a) => a.id === link) ? link : undefined,
        countOnCharge: kind.kind === 'emoney' ? onCharge : undefined,
      })
      if (kind.kind === 'card') await repo.saveCard(id, card)
      if (hasBalance && balance.trim() && amount !== before) await repo.saveBalance(id, today(), amount!)
    })
  }
  return (
    <Form title={account ? '支払い方法を変える' : `${kind.title}を追加`} error={error} action={account ? '保存する' : '追加する'} onSave={save}>
      <TextField label="名前" value={name} onChange={setName} />
      {kinds && (targets.length > 0 || !account) && (
        <Chips label={LINK_LABEL[kind.kind]!} options={[['', 'あとで決める'] as const, ...targets.map((a) => [a.id, a.name] as const)]} value={link} onPick={setLink} />
      )}
      {kinds && targets.length === 0 && <p className="m">銀行口座は「資産」で追加できます。</p>}
      {kind.kind === 'card' && (
        <div className="pair-f">
          <Select label="締め日" value={card.closingDay ?? ''} onChange={(v) => setCard({ ...card, closingDay: day(v) })}>{dayOptions}</Select>
          <Select label="引き落とし日" value={card.paymentDay ?? ''} onChange={(v) => setCard({ ...card, paymentDay: day(v) })}>{dayOptions}</Select>
          <Select label="引き落とす月" value={card.paymentMonthOffset} onChange={(v) => setCard({ ...card, paymentMonthOffset: Number(v) as CardSettings['paymentMonthOffset'] })}>
            {OFFSETS.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
          </Select>
        </div>
      )}
      {kind.kind === 'emoney' && (
        <Chips label="支出として数える日" options={[['use', '使った日'], ['charge', 'チャージした日']] as const} value={onCharge ? 'charge' : 'use'} onPick={(v) => setOnCharge(v === 'charge')} />
      )}
      {hasBalance && <NumberField label="今の残高 (円、なくても可)" value={balance} onChange={setBalance} />}
      <p className="m">カード番号や口座番号は入力しないでください。</p>
    </Form>
  )
}

interface Props {
  id: string
  onClose: () => void
  /** 年会費、特典、決済額の目標を開く */
  onOpenCard: (id: string) => void
}

export function MethodSheet({ id, onClose, onOpenCard }: Props) {
  const accounts = useAccounts()
  const dueOf = useDue()
  const [view, setView] = useState<'detail' | 'edit' | 'face' | 'charge' | 'balance'>('detail')
  const { txs, transfers, balances } = useData()
  const rules = useRecurringRules()
  const a = accounts.find((x) => x.id === id)
  if (!a) return null
  /** どこからも使われていなければ、間違えて追加したものとして削除できる */
  const unused = !txs.some((t) => t.accountId === id || t.viaAccountId === id) && !transfers.some((t) => t.fromAccountId === id || t.toAccountId === id) && !accounts.some((x) => x.linkedAccountId === id) && !rules.some((r) => r.accountId === id)
  const due = dueOf(a)
  const to = accounts.find((x) => x.id === a.linkedAccountId)
  const last = accounts.filter((x) => isMethod(x) && isActive(x)).length <= 1
  const kind: NewKind = { title: KIND_LABEL[a.kind], kind: a.kind, countOnCharge: a.countOnCharge }
  return (
    <Sheet label={a.name} onClose={onClose}>
      {(close) =>
        view === 'edit' ? <MethodForm account={a} kind={kind} close={close} />
        : view === 'face' ? <FaceForm account={a} close={close} />
        : view === 'balance' ? <BalanceForm account={a} close={close} />
        : view === 'charge' ? <ChargeForm account={a} from={to?.name} close={close} />
        : (
          <>
            <Face account={a} />
            {LINK_TO[a.kind] && (
              <div className="flow">
                <span><Badge name="card" />{a.name}</span>
                <i aria-hidden="true" />
                <span><Badge name={to?.kind === 'bank' || !to ? 'bank' : 'card'} />{to?.name ?? '未設定'}</span>
              </div>
            )}
            <div className="kv"><span>種類</span><b>{KIND_LABEL[a.kind]}</b></div>
            {a.kind === 'card' && <div className="kv"><span>引き落とし</span><b>{due ? `${formatMonthDay(due.date)}、${due.days === 0 ? '今日' : `あと ${due.days} 日`}` : '日付は未設定'}</b></div>}
            {a.kind === 'debit' && <div className="kv"><span>引き落とし</span><b>使った日</b></div>}
            {a.kind === 'emoney' && <div className="kv"><span>支出として数える日</span><b>{a.countOnCharge ? 'チャージした日' : '使った日'}</b></div>}
            {holdsBalance(a) && <button type="button" className="ghost" onClick={() => setView('balance')}>{balances.has(a.id) ? '残高を直す' : '今の残高を入れる'}</button>}
            {a.kind === 'emoney' && !a.countOnCharge && <button type="button" className="ghost" onClick={() => setView('charge')}>チャージを記録する</button>}
            <button type="button" className="ghost" onClick={() => setView('edit')}>名前や結び付け先を変える</button>
            <button type="button" className="ghost" onClick={() => setView('face')}>券面を選ぶ</button>
            {a.kind === 'card' && <button type="button" className="ghost" onClick={() => { close(); onOpenCard(a.id) }}>年会費・特典・目標を見る</button>}
            <button
              type="button" className="ghost" aria-pressed={a.pinned ?? false}
              onClick={() => { close(); void act(`${a.name} ${a.pinned ? 'の固定を外しました' : 'を先頭に固定しました'}`, () => repo.saveAccount({ id: a.id, kind: a.kind, name: a.name, pinned: !a.pinned })) }}
            >
              {a.pinned ? '先頭の固定を外す' : '先頭に固定する'}
            </button>
            {(a.kind === 'card' || (a.kind === 'emoney' && !a.countOnCharge)) && <CsvImport account={a} />}
            <button
              type="button" className="ghost red" disabled={last}
              onClick={() => { close(); void act(`${a.name} を終了しました`, () => repo.saveAccount({ id: a.id, kind: a.kind, name: a.name, endedOn: today() })) }}
            >
              使うのを終了する
            </button>
            <p className="m center">{last ? '最後の 1 つは終了できません。先に別の支払い方法を追加してください。' : '終了しても、過去の記録は残ります。'}</p>
            {unused && <button type="button" className="ghost red" onClick={() => { close(); void act(`${a.name} を削除しました`, () => repo.deleteAccount(a.id)) }}>削除する</button>}
          </>
        )
      }
    </Sheet>
  )
}

function BalanceForm({ account, close }: { account: Account; close: () => void }) {
  const { balances } = useData()
  const [text, setText] = useState(yenText(balances.get(account.id)?.amount))
  const amount = readYen(text)
  return (
    <Form
      title="今の残高" action="保存する" error={amount === null ? '残高は 0 以上の整数で入れてください。' : null}
      onSave={() => { close(); void act(`${account.name} の残高を ${formatYen(amount!)} にしました`, () => repo.saveBalance(account.id, today(), amount!)) }}
    >
      <p className="m">残高だけを直します。支出にもチャージにも数えません。</p>
      <NumberField label="今の残高 (円)" value={text} onChange={setText} />
    </Form>
  )
}

function ChargeForm({ account, from, close }: { account: Account; from: string | undefined; close: () => void }) {
  const [text, setText] = useState('')
  const amount = readYen(text)
  return (
    <Form
      title="チャージを記録する" action="記録する" error={amount ? null : '金額は 1 円以上の整数で入れてください。'}
      onSave={() => { close(); void act(`${account.name} に ${formatYen(amount!)} をチャージしました`, () => repo.addCharge(account.id, today(), amount!)) }}
    >
      <p className="m">{from ? `${from}から移した額として記録します。` : 'チャージ元は未設定です。'}支出には数えません。</p>
      <NumberField label="金額 (円)" value={text} onChange={setText} />
    </Form>
  )
}
