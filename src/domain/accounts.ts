import { addDays, addMonths, yearMonthOf } from './date'
import { merchantKeyOf } from './merchant'
import type { Account, AccountKind, BalanceSnapshot, InboxItem, IsoDate, SavingGoal, Transaction, Transfer, YearMonth } from './types'

export const KIND_LABEL: Record<AccountKind, string> = {
  bank: '銀行口座', card: 'クレジット', debit: 'デビット', emoney: '残高から支払い', touch: 'タッチ決済', cash: '現金',
  securities: 'NISA・証券', stock: '持ち株会', other: 'そのほかの資産',
}

/** 支払いに使うもの。銀行口座は、口座から直接払うときに選ぶ */
const METHOD_KINDS: readonly AccountKind[] = ['card', 'debit', 'emoney', 'touch', 'cash']
/** 資産に数えないもの。クレジットは後で払う額で、デビットとタッチ決済のお金は結び付け先にある */
const NOT_ASSET: readonly AccountKind[] = ['card', 'debit', 'touch']

export const isMethod = (a: Account): boolean => METHOD_KINDS.includes(a.kind)
/** 残高を持つ支払い方法。チャージした日に数えるものは、残高を追わない */
export const holdsBalance = (a: Account): boolean => (a.kind === 'emoney' && !a.countOnCharge) || a.kind === 'cash'
export const isActive = (a: Account): boolean => a.deletedAt === null && a.endedOn === undefined
export const isAsset = (a: Account): boolean => !NOT_ASSET.includes(a.kind)

export interface AccountBalance {
  amount: number
  /** 基準にした残高の日付 */
  asOf: IsoDate
}

/** 最新の残高に、翌日以降の取引と振替を加減する。残高の記録がなければ null。until を渡すと、その日の終わりの残高になる */
export const accountBalance = (
  accountId: string,
  snapshots: readonly BalanceSnapshot[],
  transactions: readonly Transaction[],
  transfers: readonly Transfer[],
  until: IsoDate = '9999-12-31',
): AccountBalance | null => {
  const base = snapshots
    .filter((s) => s.accountId === accountId && !s.deletedAt && s.date <= until)
    .reduce<BalanceSnapshot | null>((a, s) => (a === null || s.date > a.date ? s : a), null)
  if (!base) return null
  /** 残高を入力した日の分は、入力より後に記録したものだけを反映する */
  const later = (date: IsoDate, recordedAt: number) =>
    date <= until && (date > base.date || (date === base.date && base.source === 'manual' && recordedAt >= base.updatedAt))
  let amount = base.amount
  for (const t of transactions)
    if (t.accountId === accountId && t.deletedAt === null && later(t.date, t.createdAt)) amount += t.type === 'income' ? t.amount : -t.amount
  for (const t of transfers) {
    if (t.deletedAt !== null || !later(t.date, t.updatedAt)) continue
    if (t.fromAccountId === accountId) amount -= t.amount
    if (t.toAccountId === accountId) amount += t.amount
  }
  return { amount, asOf: base.date }
}

/** 資産に数える口座の合計 */
export const totalAssets = (accounts: readonly Account[], balances: ReadonlyMap<string, AccountBalance>): number =>
  accounts.reduce((sum, a) => sum + (isAsset(a) ? (balances.get(a.id)?.amount ?? 0) : 0), 0)

export type AssetGroup = '貯金' | 'NISA・証券' | '持ち株会' | 'そのほか'
export const assetGroup = (a: Account): AssetGroup =>
  a.kind === 'bank' ? '貯金' : a.kind === 'securities' ? 'NISA・証券' : a.kind === 'stock' ? '持ち株会' : 'そのほか'

/** 合計が 100 になる整数の割合 (最大剰余法)。0 以下の値は 0 とする */
export const percentages = (values: readonly number[]): number[] => {
  const v = values.map((x) => Math.max(0, x))
  const total = v.reduce((a, b) => a + b, 0)
  if (total === 0) return v.map(() => 0)
  const exact = v.map((x) => (x / total) * 100)
  const out = exact.map(Math.floor)
  const rest = 100 - out.reduce((a, b) => a + b, 0)
  exact
    .map((x, i) => [x - out[i], i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, rest)
    .forEach(([, i]) => out[i]++)
  return out
}

const monthEnd = (month: YearMonth): IsoDate => addDays(`${addMonths(month, 1)}-01`, -1)

export interface AssetPoint {
  month: YearMonth
  /** 残高の記録が 1 つもない月は null */
  total: number | null
}

/** 今月までの n か月の、月末 (今月は今日) の資産の合計 */
export const assetTrend = (
  today: IsoDate,
  n: number,
  accounts: readonly Account[],
  snapshots: readonly BalanceSnapshot[],
  txs: readonly Transaction[],
  transfers: readonly Transfer[],
): { points: AssetPoint[]; change: number | null } => {
  const assets = accounts.filter(isAsset)
  const now = yearMonthOf(today)
  const at = (until: IsoDate) => assets.map((a) => accountBalance(a.id, snapshots, txs, transfers, until)?.amount ?? null)
  const columns = Array.from({ length: n }, (_, i) => {
    const month = addMonths(now, i - n + 1)
    return { month, amounts: at(month === now ? today : monthEnd(month)) }
  })
  const sum = (v: ReadonlyArray<number | null>) => (v.every((x) => x === null) ? null : v.reduce<number>((a, b) => a + (b ?? 0), 0))
  const last = columns.at(-1)!.amounts
  const prev = columns.at(-2)?.amounts ?? []
  // 先月末より後に登録した口座は、増えた額に数えない
  const both = last.flatMap((x, i) => (x !== null && prev[i] != null ? [x - prev[i]!] : []))
  return {
    points: columns.map((c) => ({ month: c.month, total: sum(c.amounts) })),
    change: both.length > 0 ? both.reduce((a, b) => a + b, 0) : null,
  }
}

/** 目標に割り当てていない貯金。負なら、割り当てが貯金を超えている */
export const freeSavings = (
  accounts: readonly Account[],
  balances: ReadonlyMap<string, AccountBalance>,
  goals: readonly SavingGoal[],
): number =>
  accounts.reduce((sum, a) => sum + (a.kind === 'bank' ? (balances.get(a.id)?.amount ?? 0) : 0), 0) -
  goals.reduce((sum, g) => sum + g.currentAmount, 0)

/** 達成までの月数。達成済みは 0、積み立てなしは null */
export const monthsToGoal = (g: SavingGoal): number | null => {
  const rest = g.targetAmount - g.currentAmount
  return rest <= 0 ? 0 : g.monthlyAmount ? Math.ceil(rest / g.monthlyAmount) : null
}

/** カードの名前のうち、同じカードでも表記が分かれる部分を除く */
const cardKey = (name: string) => merchantKeyOf(name).replace(/SMBC/g, '三井住友').replace(/オリーブ/g, 'OLIVE').replace(/カード|クレジット|デビット|フレキシブルペイ|VISA|MASTERCARD|JCB|NL|[()/]/g, '')
const isOlive = (name: string) => /OLIVE|オリーブ/.test(merchantKeyOf(name))

/**
 * 利用通知のカード名に当たる支払い方法。「Olive シルバー/クレジット」のように、/ の後ろに支払いモードが付くことがある。
 * 1 つに決められなければ undefined。byRoute は、その通知に対応付けたカードで、名前で決まらないときに使う。
 */
export const matchCard = (cardName: string, accounts: readonly Account[], byRoute?: string): string | undefined => {
  const text = cardName.normalize('NFKC')
  const olive = isOlive(text)
  const mode = text.includes('/') ? text.slice(text.lastIndexOf('/') + 1) : text
  const kinds: AccountKind[] =
    mode.includes('デビット') ? ['debit'] : mode.includes('クレジット') ? ['card'] : !olive ? ['card'] : text.includes('/') ? [] : ['card', 'debit']
  const usable = accounts.filter((a) => isActive(a) && kinds.includes(a.kind) && isOlive(a.name) === olive)
  const key = cardKey(text)
  const unbranded = (k: string) => k.replace('三井住友', '')
  const fits = usable.filter((a) => {
    const own = cardKey(a.name)
    return (own.length >= 2 && key.includes(own)) || (own.startsWith('三井住友') && unbranded(own) !== '' && unbranded(own) === unbranded(key))
  })
  // デビットの利用を知らせるメールには、券種が書かれていない
  if (fits.length === 0 && key === 'OLIVE' && text.includes('/') && usable.length === 1) return usable[0]!.id
  const longest = Math.max(...fits.map((a) => cardKey(a.name).length))
  const best = fits.filter((a) => cardKey(a.name).length === longest)
  if (best.length === 1) return best[0]!.id
  return (best.length > 0 ? best : usable).find((a) => a.id === byRoute)?.id
}

/** カードや PayPay の通知なのに、何から払ったか決まっていない。黙って登録せず、確認を求める */
export const lacksCard = (source: InboxItem['source'], accountId: string | undefined) => (source === 'smbc-vpass-notice' || source === 'smbc-debit-mail' || source === 'paypay-notice') && !accountId

/**
 * デビットのメールと、別の経路の記録が、支払い方法から見て別の支払いか。
 * 店名がわからないことが多いため、同じ金額のクレジットや残高型の支払いとまとめないようにする。
 */
export const paidElsewhere = (mail: Pick<InboxItem, 'accountId'>, other: Pick<InboxItem, 'accountId'>, accounts: readonly Account[]): boolean => {
  const a = accounts.find((x) => x.id === other.accountId)
  if (!a) return false
  if (a.kind === 'card' || a.kind === 'emoney') return true
  if (!mail.accountId) return false
  const own = settle(mail.accountId, accounts).accountId
  return own !== mail.accountId && own !== settle(a.id, accounts).accountId
}

const forwards = (a: Account) => a.kind === 'debit' || a.kind === 'touch' || (a.kind === 'emoney' && a.countOnCharge === true)

/**
 * 支払いを記録する先。デビット、タッチ決済、チャージ時に数える残高型は、結び付け先の支払いになる。
 * 結び付け先がなければ、その支払い方法自身に記録する。
 */
export const settle = (id: string, accounts: readonly Account[]): { accountId: string; viaAccountId?: string } => {
  const seen = new Set<string>()
  let a = accounts.find((x) => x.id === id)
  while (a && forwards(a) && !seen.has(a.id)) {
    seen.add(a.id)
    const next = accounts.find((x) => x.id === a!.linkedAccountId && x.deletedAt === null)
    if (!next || seen.has(next.id)) break
    a = next
  }
  return !a || a.id === id ? { accountId: id } : { accountId: a.id, viaAccountId: id }
}

/** その支払い方法で使った額。タッチ決済の分は、元の支払い方法にも含める */
export const methodSpend = (id: string, from: IsoDate, to: IsoDate, accounts: readonly Account[], txs: readonly Transaction[]): number => {
  const ids = new Set([id, ...accounts.filter((a) => a.kind === 'touch' && a.linkedAccountId === id).map((a) => a.id)])
  return txs.reduce(
    (sum, t) =>
      t.deletedAt === null && t.date >= from && t.date <= to && (ids.has(t.viaAccountId ?? '') || t.accountId === id)
        ? sum + (t.type === 'expense' ? t.amount : -t.amount)
        : sum,
    0,
  )
}

/** 固定したもの、最近使ったもの、名前の順に並べる */
export const orderMethods = (methods: readonly Account[], txs: readonly Transaction[]): Account[] => {
  const used = new Map<string, number>()
  for (const t of txs) {
    const id = t.viaAccountId ?? t.accountId
    if (id && t.deletedAt === null) used.set(id, Math.max(used.get(id) ?? 0, t.createdAt))
  }
  return [...methods].sort(
    (a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'ja'),
  )
}
