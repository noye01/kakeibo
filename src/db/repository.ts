import { v7 as uuidv7 } from 'uuid'
import Dexie from 'dexie'
import { accountBalance, isActive, lacksCard, matchCard, paidElsewhere, settle } from '../domain/accounts'
import { buildBackup, mergeById, type Backup } from '../domain/backup'
import { budgetFor } from '../domain/budget'
import { addDays, addMonths } from '../domain/date'
import { KIND_NAME, SALARY_CATEGORY } from '../domain/payslip'
import { generateRecurring, isRecurringId, recurringId } from '../domain/recurring'
import { maxMonth, mergeRecord, SYNC_KINDS, type SyncKind } from '../domain/sync'
import {
  balanceId,
  budgetId,
  daysBetween,
  findSamePayment,
  guessCategory,
  FALLBACK_CATEGORY,
  inboxId,
  inboxTransactionId,
  merchantKeyOf,
  merchantRuleId,
  MERGE_WINDOW_DAYS,
  transferId,
} from '../domain/merchant'
import { payPayAccount, type PayPayScreen } from '../domain/paypay'
import { parseNotice, parseSuicaNotice, type RawNotice, type SuicaNotice } from '../domain/notice'
import { closingBalance, isSalary, mayBeTransfer, withKeys, type Statement } from '../domain/statement'
import type {
  Account,
  AccountKind,
  BalanceSnapshot,
  Budget,
  CardBenefit,
  CardSettings,
  Category,
  InboxItem,
  IsoDate,
  Loan,
  MerchantRule,
  Payslip,
  RecurringRule,
  SavingGoal,
  StatementFormat,
  Transaction,
  Transfer,
  TxType,
  YearMonth,
} from '../domain/types'
import type { JournalEntry, KakeiboDB } from './db'

export interface TxInput {
  date: IsoDate
  type: TxType
  amount: number
  categoryId: string
  memo: string
  /** 使った支払い方法か口座。null は外す。編集時に省略すると変更しない */
  accountId?: string | null
}

export interface ImportSummary {
  transactions: number
  categories: number
  recurringRules: number
}

export interface IngestSummary {
  accepted: number
  pending: number
  merged: number
}

export interface StatementSummary extends IngestSummary {
  transfers: number
  /** 以前に取り込んだ明細 */
  known: number
  unreadable: number
}

/** モバイル Suica の通知の続きを読むための記録。端末ごとに持ち、同期しない */
interface SuicaState {
  key: 'suica'
  /** 最後に処理した Suica の通知の時刻。まだなければ 0 */
  postedAt: number
  /** 入場した時刻。改札の中にいなければ null */
  enteredAt: number | null
  /** 残高を追っている支払い方法 */
  accountId: string | null
  /** false なら、その支払い方法の残高をまだ通知で受け取っていない (0.6.4 の記録にはない) */
  tracking?: boolean
  /** 最後の通知の残高。手で直した残高との差をチャージや支払いと取り違えないよう、画面に出す残高とは別に持つ */
  base?: BalanceSnapshot
}
/** チャージしてから、次の Suica の通知で残高の増加に気付くまでの最長の日数 */
const MAX_CHARGE_DELAY_DAYS = 31
/** 入場から出場までとみなす最長の時間。出場の通知を取りこぼしても、翌日の買い物を運賃にしない */
const MAX_RIDE_MS = 4 * 3_600_000
const SUICA_NAME = /suica|スイカ/i

/** 取り込み 1 回の間に使う、照合相手の索引 */
interface MatchContext {
  accounts: Account[]
  items: Map<number, InboxItem[]>
  transactions: Map<number, Transaction[]>
  /** 自動記録と結び付いている取引 */
  linked: Set<string>
  transfers: Transfer[]
}

/** 口座の変更。undefined を渡した項目は外す */
export type AccountInput = { id?: string; kind: AccountKind; name: string } & Partial<
  Pick<Account, 'linkedAccountId' | 'pinned' | 'countOnCharge' | 'principal' | 'endedOn' | 'face' | 'photo'>
>

export type PayslipInput = Omit<Payslip, 'id' | 'member' | 'transactionId' | 'updatedAt' | 'deletedAt'> & { id?: string }

/** 明細の収入。link は、登録済みか、これから定期取引で登録される取引の ID。なければ accountId を入金先にして新しく登録する */
export interface PayslipIncome {
  link: string | null
  accountId: string | null
}

/** 取り消しに渡す、1 回の操作の記録 */
export type Undo = JournalEntry[]

/** 画面で確かめた、PayPay の取引 */
export type PayPayRecord = Pick<PayPayScreen, 'kind' | 'no' | 'at' | 'merchant'> & { date: IsoDate; amount: number }
const payPayKey = (s: PayPayRecord) => s.no || `${s.at ?? s.date}|${s.amount}|${s.merchant}`
const payPayId = (s: PayPayRecord) => inboxId('paypay-notice', payPayKey(s))

const FALLBACK_INCOME = 'cat-other-in'

const groupByAmount = <T extends { amount: number | null }>(records: readonly T[]): Map<number, T[]> => {
  const map = new Map<number, T[]>()
  for (const r of records) if (r.amount !== null) map.set(r.amount, [...(map.get(r.amount) ?? []), r])
  return map
}

export const createRepository = (db: KakeiboDB, clock: () => number = Date.now) => {
  /** 端末の時計が戻っていても、編集後の updatedAt が必ず前の値より大きくなるようにする */
  const after = (prev: number | undefined) => Math.max(clock(), (prev ?? 0) + 1)

  /** 入力者として記録する、この端末の利用者名 */
  const createdBy = async (): Promise<Pick<Transaction, 'createdBy'>> => {
    const member = (await db.meta.get('sync'))?.member
    return member ? { createdBy: member } : {}
  }

  /** 使用できるカテゴリを返す。削除済みなら「その他」、それも無ければ同じ区分の先頭のカテゴリ */
  const usableCategory = async (id: string, type: TxType): Promise<string> => {
    const alive = (await db.categories.toArray()).filter((c) => c.deletedAt === null && c.type === type)
    const fallback = type === 'expense' ? FALLBACK_CATEGORY : FALLBACK_INCOME
    const pick = alive.find((c) => c.id === id) ?? alive.find((c) => c.id === fallback)
    return (pick ?? alive.sort((a, b) => a.sortOrder - b.sortOrder)[0])?.id ?? id
  }

  const resolveCategory = async (merchant: string, type: TxType = 'expense'): Promise<{ categoryId: string; learned: boolean }> => {
    const key = merchantKeyOf(merchant)
    const rule = key ? await db.merchantRules.get(merchantRuleId(key)) : undefined
    if (rule) {
      const c = await db.categories.get(rule.categoryId)
      if (c && c.deletedAt === null && c.type === type) return { categoryId: c.id, learned: true }
    }
    const guess = type === 'expense' ? guessCategory(key) : isSalary(merchant) ? SALARY_CATEGORY : FALLBACK_INCOME
    return { categoryId: await usableCategory(guess, type), learned: false }
  }

  /** 店名とカテゴリの対応を記憶し、同じ店の未確認の取引にも適用する */
  const learn = async (merchant: string, categoryId: string): Promise<void> => {
    const merchantKey = merchantKeyOf(merchant)
    if (!merchantKey) return
    const id = merchantRuleId(merchantKey)
    const prev = await db.merchantRules.get(id)
    if (prev?.categoryId !== categoryId || prev.transfer)
      await db.merchantRules.put({ id, merchantKey, categoryId, updatedAt: after(prev?.updatedAt) })
    const type = (await db.categories.get(categoryId))?.type
    const same = await db.inboxItems
      .where('status')
      .equals('accepted')
      .filter((i) => i.transactionId !== null && merchantKeyOf(i.merchant) === merchantKey)
      .toArray()
    for (const i of same) {
      const t = await db.transactions.get(i.transactionId!)
      if (t?.unconfirmed && t.deletedAt === null && t.type === type)
        await db.transactions.update(t.id, { categoryId, unconfirmed: lacksCard(i.source, t.accountId), updatedAt: after(t.updatedAt) })
    }
  }

  /** 通知の経路に対応付けたカード */
  const noticeAccount = async (source: InboxItem['source']): Promise<string | undefined> =>
    source === 'csv' ? undefined : (await db.accounts.filter((a) => a.deletedAt === null && a.card?.noticeSource === source).first())?.id

  /** 通知に書かれたカード名と支払いモードに当たる支払い方法。決まらなければ、経路に対応付けたカードを使う */
  const namedCard = async (source: InboxItem['source'], cardName: string): Promise<string | undefined> => {
    const byRoute = await noticeAccount(source)
    return cardName ? matchCard(cardName, await db.accounts.toArray(), byRoute) : byRoute
  }

  /** 口座が決まっていない取引に、支払いに使った口座を記録する */
  const assignAccount = async (transactionId: string | null | undefined, accountId: string): Promise<void> => {
    const t = transactionId ? await db.transactions.get(transactionId) : undefined
    if (t && !t.accountId && t.deletedAt === null) await db.transactions.update(t.id, { ...settle(accountId, await db.accounts.toArray()), updatedAt: after(t.updatedAt) })
  }

  /** 記録を取引として登録する。取引 ID は記録の ID から決まるため、2 台で処理しても 1 件に収束する */
  const accept = async (item: InboxItem, amount: number, categoryId: string, unconfirmed: boolean, card?: string | null, at = clock()): Promise<void> => {
    const id = inboxTransactionId(item.id)
    const prev = await db.transactions.get(id)
    const accountId = item.accountId ?? (card === null ? undefined : await noticeAccount(item.source))
    await db.transactions.put({
      id,
      date: item.date,
      type: item.type,
      amount,
      categoryId,
      memo: item.merchant,
      // Suica の残高は通知の時点の値なので、後から確認した支払いも、その残高に含まれるものとして扱う
      createdAt: prev?.createdAt ?? (item.source === 'suica-notice' ? item.updatedAt : at),
      ...(prev ? prev.createdBy !== undefined && { createdBy: prev.createdBy } : await createdBy()),
      updatedAt: after(prev?.updatedAt),
      deletedAt: null,
      unconfirmed,
      ...(accountId && settle(accountId, await db.accounts.toArray())),
    })
    const { reason: _, ...rest } = item
    await db.inboxItems.put({
      ...rest,
      amount,
      suggestedCategoryId: categoryId,
      status: 'accepted',
      mergedInto: null,
      transactionId: id,
      rawText: '',
      updatedAt: after(item.updatedAt),
    })
  }

  /** 既存の支払いにまとめる。既存側に店名が無ければ補う */
  const mergeInto = async (item: InboxItem, target: InboxItem): Promise<void> => {
    await db.inboxItems.put({ ...item, status: 'merged', mergedInto: target.id, rawText: '' })
    if (merchantKeyOf(target.merchant) || !merchantKeyOf(item.merchant)) return
    await db.inboxItems.update(target.id, { merchant: item.merchant, updatedAt: after(target.updatedAt) })
    const t = target.transactionId ? await db.transactions.get(target.transactionId) : undefined
    if (!t?.unconfirmed || t.deletedAt !== null) return
    const { categoryId, learned } = await resolveCategory(item.merchant)
    await db.transactions.update(t.id, {
      categoryId,
      memo: item.merchant,
      unconfirmed: !learned,
      updatedAt: after(t.updatedAt),
    })
  }

  /** 手入力の振替。どの口座の CSV にも属さないので、あとで取り込んだ明細と照合される */
  const addManualTransfer = async (fromAccountId: string | null, toAccountId: string, date: IsoDate, amount: number, memo: string) => {
    await db.transfers.add({ id: uuidv7(), date, amount, fromAccountId, toAccountId, sourceAccountId: 'manual', memo, updatedAt: clock(), deletedAt: null })
  }

  /** 持ち主が、この端末の利用者である給与明細 */
  const ownPayslips = async (): Promise<Payslip[]> => {
    const member = (await db.meta.get('sync'))?.member
    const all = await db.payslips.toArray()
    return member === undefined ? all : all.filter((p) => p.member === member || p.member === undefined)
  }

  /** 明細の差引支給額を、収入 1 件として登録するか、登録済みの収入と結び付ける */
  const payslipIncome = async (p: PayslipInput, { link, accountId }: PayslipIncome): Promise<string> => {
    const now = clock()
    const t = link ? await db.transactions.get(link) : undefined
    if (t) {
      if (t.amount !== p.net || t.deletedAt !== null) await db.transactions.update(t.id, { amount: p.net, deletedAt: null, updatedAt: after(t.updatedAt) })
      return t.id
    }
    const rule = link ? (await db.recurringRules.toArray()).find((r) => link.startsWith(recurringId(r.id, ''))) : undefined
    const account = rule?.accountId ?? accountId
    const id = link ?? uuidv7()
    // 配偶者にも届く記録なので、明細があることは書かない
    await db.transactions.add({
      id, date: p.payDate, type: 'income', amount: p.net, createdAt: now, updatedAt: now, deletedAt: null,
      categoryId: rule?.categoryId ?? (await usableCategory(SALARY_CATEGORY, 'income')), memo: rule?.memo ?? KIND_NAME[p.kind],
      ...(!rule && (await createdBy())), ...(account && settle(account, await db.accounts.toArray())),
    })
    return id
  }

  /** 使った日に数える、ただ 1 つの Suica。複数あるときは、どれの通知か決められない */
  const suicaAccount = (accounts: readonly Account[]): Account | undefined => {
    const found = accounts.filter((a) => a.kind === 'emoney' && isActive(a) && SUICA_NAME.test(a.name.normalize('NFKC')))
    return found.length === 1 ? found[0] : undefined
  }

  /**
   * 乗車ごとに記録する Suica を返し、初めてのときだけ用意する。未登録なら追加し、チャージした日に数える設定なら使った日に変える。
   * その後にユーザーが設定を戻したり削除したりしたら、そのままにする。
   */
  const prepareSuica = async (): Promise<{ state: SuicaState; suica: Account | undefined }> => {
    const states = db.table<SuicaState, string>('meta')
    const prev = await states.get('suica')
    if (!prev && !(await db.accounts.toArray()).some((a) => a.deletedAt === null && SUICA_NAME.test(a.name.normalize('NFKC'))))
      await db.accounts.add({ id: uuidv7(), kind: 'emoney', name: 'Suica', format: null, lastImportedOn: null, updatedAt: clock(), deletedAt: null })
    const suica = suicaAccount(await db.accounts.toArray())
    if (prev && prev.accountId === (suica?.id ?? null)) return { state: prev, suica }
    // 追う支払い方法が変わったら、残高は次の通知から追い直す
    const state: SuicaState = { key: 'suica', postedAt: 0, enteredAt: null, ...prev, accountId: suica?.id ?? null, tracking: false, base: undefined }
    await states.put(state)
    if (!suica?.countOnCharge) return { state, suica }
    await db.accounts.update(suica.id, { countOnCharge: false, updatedAt: after(suica.updatedAt) })
    return { state, suica: { ...suica, countOnCharge: false } }
  }

  const isSuicaCharge = (item: InboxItem) => item.type === 'expense' && /モバイルSUICA|^SUICA/.test(merchantKeyOf(item.merchant))

  /** カードや銀行の記録が Suica へのチャージなら、チャージ先を返す。チャージした日に数える設定なら支出のままにする */
  const chargedSuica = async (item: InboxItem): Promise<Account | undefined> => {
    if (!isSuicaCharge(item)) return undefined
    const suica = suicaAccount(await db.accounts.toArray())
    return suica?.countOnCharge || suica?.id === item.accountId ? undefined : suica
  }

  /**
   * チャージを振替として記録する。記録済みなら、チャージ元だけを正しくする。
   * 残高の増加から作った振替は、何回分かのチャージの合計のことがあるため、この 1 回分を切り出す。
   */
  const recordCharge = async (item: InboxItem, suica: Account, from: string | null): Promise<void> => {
    if (from && !suica.linkedAccountId) await db.accounts.update(suica.id, { linkedAccountId: from, updatedAt: after(suica.updatedAt) })
    const claims = await db.inboxItems.filter((i) => i.transferId !== undefined).toArray()
    const claimed = new Set(claims.map((i) => i.transferId))
    const taken = new Set(claims.filter((i) => i.source === item.source && i.accountId === item.accountId).map((i) => i.transferId))
    const fromBalance = (t: Transfer) => t.sourceAccountId === suica.id && !claimed.has(t.id)
    const near = (await db.transfers.toArray())
      .filter((t) => {
        if (t.deletedAt !== null || t.toAccountId !== suica.id || taken.has(t.id)) return false
        const days = daysBetween(t.date, item.date)
        // アプリでのチャージには通知がないため、残高の増加は次に Suica を使った日の記録になる
        return days <= MERGE_WINDOW_DAYS || (fromBalance(t) && t.date >= item.date && days <= MAX_CHARGE_DELAY_DAYS)
      })
      .sort((a, b) => daysBetween(a.date, item.date) - daysBetween(b.date, item.date))
    const same = near.find((t) => t.amount === item.amount)
    const sum = same ? undefined : near.find((t) => fromBalance(t) && t.amount > item.amount!)
    const id = same?.id ?? transferId(item.id)
    const date = sum && sum.date < item.date ? sum.date : item.date
    if (!same) {
      const prev = await db.transfers.get(id)
      await db.transfers.put({
        id, date, amount: item.amount!, fromAccountId: from ?? sum?.fromAccountId ?? null, toAccountId: suica.id,
        sourceAccountId: item.accountId ?? suica.id, memo: 'チャージ', updatedAt: after(prev?.updatedAt), deletedAt: null,
      })
      if (sum) await db.transfers.update(sum.id, { amount: sum.amount - item.amount!, updatedAt: after(sum.updatedAt) })
    } else if (from && same.fromAccountId !== from) await db.transfers.update(id, { fromAccountId: from, updatedAt: after(same.updatedAt) })
    // 残高に含まれている振替を書き換えたときは、残高より新しい記録にしない
    const known = sum ?? same
    if (known) {
      const states = db.table<SuicaState, string>('meta')
      const base = (await states.get('suica'))?.base
      if (base?.accountId === suica.id && (base.date === known.date || base.date === date) && base.updatedAt > known.updatedAt)
        await states.update('suica', { base: { ...base, updatedAt: after(base.updatedAt) + 1 } })
      for (const d of new Set([known.date, date])) {
        const snapshot = await db.balanceSnapshots.get(balanceId(suica.id, d))
        if (snapshot && snapshot.updatedAt > known.updatedAt) await db.balanceSnapshots.update(snapshot.id, { updatedAt: after(snapshot.updatedAt) + 1 })
      }
    }
    const { reason: _, ...rest } = item
    await db.inboxItems.put({ ...rest, status: 'ignored', transferId: id, rawText: '', updatedAt: after(item.updatedAt) })
  }

  /**
   * モバイル Suica の通知を 1 件取り込む。
   * 支払いは支出、残高の増加はチャージ (振替)、通知のない減少は確認待ちにする。
   */
  const ingestSuica = async (n: SuicaNotice, rawText: string, out: IngestSummary): Promise<void> => {
    const { state, suica } = await prepareSuica()
    if (n.postedAt <= state.postedAt) return
    const riding = state.enteredAt !== null && n.postedAt - state.enteredAt <= MAX_RIDE_MS
    await db.table<SuicaState, string>('meta').put({
      ...state, postedAt: n.postedAt, tracking: true,
      // 定期券の区間内では出場も「支払いなし」になるため、続けて届いたら出場とみなす
      enteredAt: n.noPayment && !riding ? n.postedAt : null,
    })
    // チャージした日に数える設定へ戻されている。二重に数えないよう何も記録しない
    if (suica?.countOnCharge) return

    const now = clock()
    const record = async (key: string, amount: number, category: string, merchant: string, status: 'ride' | 'paid' | 'missed') => {
      const id = inboxId('suica-notice', key)
      if (await db.inboxItems.get(id)) return
      const categoryId = await usableCategory(category, 'expense')
      const item: InboxItem = {
        id, source: 'suica-notice', sourceKey: key, date: n.date, amount, type: 'expense', merchant, suggestedCategoryId: categoryId,
        status: 'pending', mergedInto: null, transactionId: null, groupId: null, updatedAt: now,
        rawText: status === 'missed' ? `通知のない支払いの合計です。前回の残高との差から計算しました。\n${rawText}` : '',
        ...(suica && { accountId: suica.id }),
      }
      if (status === 'missed') {
        await db.inboxItems.add(item)
        out.pending++
      } else {
        await accept(item, amount, categoryId, status === 'paid')
        out.accepted++
      }
    }

    if (suica && state.tracking !== false) {
      const expected = accountBalance(
        suica.id,
        state.base ? [state.base] : await db.balanceSnapshots.where('accountId').equals(suica.id).toArray(),
        await db.transactions.filter((t) => t.accountId === suica.id).toArray(),
        await db.transfers.toArray(),
      )
      const missing = expected ? expected.amount - n.spent - n.balance : 0
      if (missing > 0) await record(`${n.sourceKey}|missed`, missing, riding ? 'cat-transport' : FALLBACK_CATEGORY, 'Suica の支払い', 'missed')
      if (missing < 0) {
        const from = suica.linkedAccountId ? settle(suica.linkedAccountId, await db.accounts.toArray()).accountId : null
        await db.transfers.put({
          id: transferId(inboxId('suica-notice', `${n.sourceKey}|charge`)), date: n.date, amount: -missing, fromAccountId: from, toAccountId: suica.id,
          sourceAccountId: suica.id, memo: 'チャージ', updatedAt: now, deletedAt: null,
        })
      }
    }
    if (n.spent > 0) await record(n.sourceKey, n.spent, riding ? 'cat-transport' : FALLBACK_CATEGORY, riding ? 'Suica の運賃' : 'Suica の支払い', riding ? 'ride' : 'paid')
    if (suica) {
      const id = balanceId(suica.id, n.date)
      const prev = await db.balanceSnapshots.get(id)
      const base: BalanceSnapshot = { id, accountId: suica.id, date: n.date, amount: n.balance, source: 'manual', updatedAt: Math.max(after(prev?.updatedAt), now + 1) }
      await db.balanceSnapshots.put(base)
      await db.table<SuicaState, string>('meta').update('suica', { base })
    }
  }

  const loadContext = async (): Promise<MatchContext> => {
    const items = await db.inboxItems.toArray()
    return {
      accounts: (await db.accounts.toArray()).filter((a) => a.deletedAt === null),
      items: groupByAmount(items),
      transactions: groupByAmount((await db.transactions.toArray()).filter((t) => t.deletedAt === null)),
      linked: new Set(items.flatMap((i) => (i.transactionId ? [i.transactionId] : []))),
      transfers: (await db.transfers.toArray()).filter((t) => t.deletedAt === null),
    }
  }

  /** 摘要に名前が含まれる、登録済みのほかの口座。1 つに決まらなければ undefined */
  const namedAccount = (item: InboxItem, accounts: readonly Account[]): Account | undefined => {
    const key = merchantKeyOf(item.merchant)
    const found = accounts.filter((a) => {
      const name = merchantKeyOf(a.name)
      return a.id !== item.accountId && name.length >= 2 && key.includes(name)
    })
    return found.length === 1 ? found[0] : undefined
  }

  /** 収支に含めない移動として登録する。相手の口座の CSV から登録済みなら、二重に作らない */
  const recordTransfer = async (item: InboxItem, other: string | null, ctx: MatchContext): Promise<void> => {
    const own = item.accountId!
    const [from, to] = item.type === 'expense' ? [own, other] : [other, own]
    const taken = new Set((ctx.items.get(item.amount!) ?? []).filter((i) => i.accountId === own).map((i) => i.transferId))
    const same = ctx.transfers.find(
      (t) =>
        t.sourceAccountId !== own &&
        t.amount === item.amount &&
        t.fromAccountId === from &&
        t.toAccountId === to &&
        !taken.has(t.id) &&
        daysBetween(t.date, item.date) <= MERGE_WINDOW_DAYS,
    )
    const id = same?.id ?? transferId(item.id)
    if (!same) {
      const prev = await db.transfers.get(id)
      const t: Transfer = {
        id,
        date: item.date,
        amount: item.amount!,
        fromAccountId: from,
        toAccountId: to,
        sourceAccountId: own,
        memo: item.merchant,
        updatedAt: after(prev?.updatedAt),
        deletedAt: null,
      }
      await db.transfers.put(t)
      ctx.transfers.push(t)
    }
    const { reason: _, ...rest } = item
    await db.inboxItems.put({ ...rest, status: 'ignored', transferId: id, updatedAt: after(item.updatedAt) })
  }

  /** カードに対応付けた定期取引のうち、この支払いに当たるもの。別の記録と結び付いたものは除く */
  const recurringPayment = async (accountId: string, amount: number, date: IsoDate): Promise<Transaction | undefined> => {
    const near = await db.transactions
      .where('date')
      .between(addDays(date, -MERGE_WINDOW_DAYS), addDays(date, MERGE_WINDOW_DAYS), true, true)
      .filter((t) => isRecurringId(t.id) && t.deletedAt === null && t.accountId === accountId && t.amount === amount && t.type === 'expense')
      .toArray()
    for (const t of near) if ((await db.inboxItems.where('transactionId').equals(t.id).count()) === 0) return t
    return undefined
  }

  /** 明細 1 件を、振替・既存の取引への統合・新しい取引・確認待ちのいずれかにする */
  const placeRow = async (item: InboxItem, kind: AccountKind, ctx: MatchContext): Promise<keyof StatementSummary> => {
    const key = merchantKeyOf(item.merchant)
    const rule = key ? await db.merchantRules.get(merchantRuleId(key)) : undefined
    const hold = async (reason: InboxItem['reason']) => {
      await db.inboxItems.put({ ...item, status: 'pending', reason })
      return 'pending' as const
    }
    const suica = await chargedSuica(item)
    if (suica) {
      await recordCharge(item, suica, item.accountId!)
      return 'transfers'
    }
    const { categoryId, learned } = await resolveCategory(item.merchant, item.type)
    if (kind !== 'card') {
      if (rule?.transfer && rule.transfer.accountId !== item.accountId) {
        await recordTransfer(item, rule.transfer.accountId, ctx)
        return 'transfers'
      }
      if (!learned) {
        const other = namedAccount(item, ctx.accounts)
        if (other) {
          await recordTransfer(item, other.id, ctx)
          return 'transfers'
        }
        if (mayBeTransfer(item.merchant)) return hold('transfer')
      }
    } else if (item.type === 'income') return hold('transfer') // 返品・キャッシュバック・支払いのどれかを判定できない

    // 銀行の明細に載るのは口座から直接払ったものだけなので、デビット以外のカードや PayPay の通知とは照合しない
    const debit = (i: InboxItem) => ctx.accounts.find((a) => a.id === i.accountId)?.kind === 'debit'
    const own = (i: InboxItem) => settle(i.accountId!, ctx.accounts).accountId === item.accountId
    const pool = (ctx.items.get(item.amount!) ?? []).filter(
      (i) => i.id !== item.id && i.type === item.type && (debit(i) ? own(i) : i.source === 'smbc-debit-mail' ? kind !== 'card' : kind === 'card' || i.source === 'smbc-bank-notice'),
    )
    const manual = (ctx.transactions.get(item.amount!) ?? []).filter(
      (t) => t.type === item.type && !ctx.linked.has(t.id) && daysBetween(t.date, item.date) <= MERGE_WINDOW_DAYS,
    )
    const candidates = [
      ...findSamePayment(item, pool).map((i) => ({ date: i.date, name: i.merchant, item: i, tx: undefined })),
      ...manual.map((t) => ({ date: t.date, name: t.memo, item: undefined, tx: t })),
    ].sort((a, b) => daysBetween(a.date, item.date) - daysBetween(b.date, item.date))
    const [best, ...others] = candidates
    if (!best) {
      await accept(item, item.amount!, categoryId, !learned)
      const saved = await db.inboxItems.get(item.id)
      ctx.items.set(item.amount!, [...(ctx.items.get(item.amount!) ?? []), saved!])
      ctx.linked.add(inboxTransactionId(item.id))
      return 'accepted'
    }
    // 最も近い日の候補が複数あっても、内容が同じならどれを選んでも結果は変わらない
    const distance = daysBetween(best.date, item.date)
    if (others.some((o) => daysBetween(o.date, item.date) === distance && (o.date !== best.date || o.name !== best.name)))
      return hold('duplicate')

    const { reason: _, ...rest } = item
    if (best.item) {
      await mergeInto(rest, best.item)
      const target = best.item.transactionId ? await db.transactions.get(best.item.transactionId) : undefined
      // 通知の経路からはカードを取り違えることがあるため、明細の口座を優先する
      if (target && target.accountId !== item.accountId && (best.item.source !== 'csv' || !target.accountId))
        await db.transactions.update(target.id, { accountId: item.accountId, updatedAt: after(target.updatedAt) })
    } else {
      const t = (await db.transactions.get(best.tx.id))!
      await db.transactions.update(t.id, { accountId: item.accountId, updatedAt: after(t.updatedAt) })
      await db.inboxItems.put({ ...rest, status: 'merged', transactionId: t.id })
      ctx.linked.add(t.id)
    }
    const saved = await db.inboxItems.get(item.id)
    ctx.items.set(item.amount!, [...(ctx.items.get(item.amount!) ?? []), saved!])
    return 'merged'
  }

  /** 振替か収支かを 1 件決めたら、同じ摘要の確認待ちにも適用する */
  const settleSimilar = async (item: InboxItem): Promise<void> => {
    const key = merchantKeyOf(item.merchant)
    if (!key || item.source !== 'csv') return
    const similar = (await db.inboxItems.where('status').equals('pending').toArray()).filter(
      (i) => i.reason === 'transfer' && i.type === item.type && i.accountId === item.accountId && merchantKeyOf(i.merchant) === key,
    )
    if (similar.length === 0) return
    const ctx = await loadContext()
    const kind = (await db.accounts.get(item.accountId!))?.kind ?? 'bank'
    for (const i of similar) await placeRow({ ...i, updatedAt: after(i.updatedAt) }, kind, ctx)
  }

  const allTables = [
    db.transactions, db.categories, db.inboxItems, db.merchantRules, db.meta, db.accounts, db.balanceSnapshots, db.transfers,
  ]
  const noticeTables = [db.transactions, db.categories, db.inboxItems, db.merchantRules, db.meta, db.accounts]

  return {
    async addTransaction({ accountId, ...input }: TxInput): Promise<string> {
      const now = clock()
      const id = uuidv7()
      const paid = accountId ? settle(accountId, await db.accounts.toArray()) : {}
      await db.transactions.add({ ...input, id, createdAt: now, updatedAt: now, deletedAt: null, ...(await createdBy()), ...paid })
      return id
    },

    async updateTransaction(id: string, { accountId, ...input }: TxInput): Promise<void> {
      await db.transaction('rw', db.transactions, db.categories, db.inboxItems, db.merchantRules, db.accounts, async () => {
        const prev = await db.transactions.get(id)
        if (!prev) return
        // 支払い方法を変えないときは、記録した時点の結び付け先を保つ
        const keep = accountId === undefined || accountId === (prev.viaAccountId ?? prev.accountId ?? null)
        const paid = keep || !accountId ? {} : settle(accountId, await db.accounts.toArray())
        await db.transactions.update(id, {
          ...input,
          ...(!keep && { accountId: undefined, viaAccountId: undefined, ...paid }),
          ...(prev.unconfirmed === undefined ? {} : { unconfirmed: false }),
          updatedAt: after(prev.updatedAt),
        })
        const item = await db.inboxItems.where('transactionId').equals(id).first()
        if (item && (prev.unconfirmed || prev.categoryId !== input.categoryId)) await learn(item.merchant, input.categoryId)
      })
    },

    /** 確認待ちの取引の費目か支払い方法を選ぶ。OK を押すまでは未確認のままにする */
    async reviewTransaction(id: string, { categoryId, accountId }: { categoryId?: string; accountId?: string }): Promise<void> {
      await db.transaction('rw', db.transactions, db.accounts, async () => {
        const t = await db.transactions.get(id)
        if (!t?.unconfirmed) return
        const paid = accountId ? { viaAccountId: undefined, ...settle(accountId, await db.accounts.toArray()) } : {}
        await db.transactions.update(id, { ...(categoryId && { categoryId }), ...paid, updatedAt: after(t.updatedAt) })
      })
    },

    /** 未確認の取引を、表示中のカテゴリのまま確認済みにする。次回から同じ店は確認なしで登録する */
    async confirmTransactions(ids: readonly string[]): Promise<void> {
      await db.transaction('rw', db.transactions, db.categories, db.inboxItems, db.merchantRules, async () => {
        for (const id of ids) {
          const t = await db.transactions.get(id)
          if (!t?.unconfirmed) continue
          await db.transactions.update(id, { unconfirmed: false, updatedAt: after(t.updatedAt) })
          const item = await db.inboxItems.where('transactionId').equals(id).first()
          if (item) await learn(item.merchant, t.categoryId)
        }
      })
    },

    /** 決済通知を取り込む。同じ通知を何度渡しても結果は変わらない */
    async ingestNotices(notices: readonly RawNotice[]): Promise<IngestSummary> {
      const out: IngestSummary = { accepted: 0, pending: 0, merged: 0 }
      await db.transaction('rw', allTables, async () => {
        for (const n of [...notices].sort((a, b) => a.postedAt - b.postedAt)) {
          const s = parseSuicaNotice(n)
          if (s) {
            await ingestSuica(s, `${n.title}\n${n.text}`.trim(), out)
            continue
          }
          const parsed = parseNotice(n)
          if (!parsed) continue
          const { cardName, paySource, ...p } = parsed
          const id = inboxId(p.source, p.sourceKey)
          const payPay = payPayAccount(paySource, await db.accounts.toArray())?.id
          const card = payPay ?? (await namedCard(p.source, cardName))
          const known = await db.inboxItems.get(id)
          if (known) {
            // カードを決められずに登録した通知が、更新後にもう一度届いたら、カードだけを補う
            if (known.status === 'accepted' && !known.accountId && (cardName || payPay) && card) {
              await assignAccount(known.transactionId, card)
              await db.inboxItems.update(id, { accountId: card, updatedAt: after(known.updatedAt) })
            }
            continue
          }
          const from = card && settle(card, await db.accounts.toArray()).accountId
          const { categoryId, learned } = await resolveCategory(p.merchant)
          const item: InboxItem = {
            ...p,
            id,
            type: 'expense',
            suggestedCategoryId: categoryId,
            status: 'pending',
            mergedInto: null,
            transactionId: null,
            groupId: null,
            updatedAt: clock(),
            ...((cardName || payPay) && card && { accountId: card }),
          }
          if (p.amount === null) {
            await db.inboxItems.add(item)
            out.pending++
            continue
          }
          if (isSuicaCharge(item)) await prepareSuica()
          const suica = await chargedSuica(item)
          if (suica) {
            await recordCharge(item, suica, from ?? null)
            continue
          }
          const recurring = from ? await recurringPayment(from, p.amount, p.date) : undefined
          if (recurring) {
            await db.inboxItems.put({ ...item, status: 'merged', transactionId: recurring.id, rawText: '' })
            out.merged++
            continue
          }
          const accounts = await db.accounts.toArray()
          const same = findSamePayment(item, await db.inboxItems.toArray()).filter((i) =>
            item.source === 'smbc-debit-mail' ? !paidElsewhere(item, i, accounts) : i.source !== 'smbc-debit-mail' || !paidElsewhere(i, item, accounts))
          if (same.length > 1) {
            await db.inboxItems.add(item)
            out.pending++
          } else if (same.length === 1) {
            await mergeInto(item, same[0]!)
            if (card) await assignAccount(same[0]!.transactionId, card)
            out.merged++
          } else {
            await accept(item, p.amount, categoryId, !learned || lacksCard(p.source, card), card ?? null, Math.min(n.postedAt, clock()))
            out.accepted++
          }
        }
      })
      return out
    },

    /** PayPay の取引の画面が登録済みかと、同じ日に同じ金額で登録済みの支払い。別の取引番号で登録したものは除く */
    async findPayPay(s: PayPayRecord): Promise<{ known: boolean; same: Transaction[] }> {
      const id = payPayId(s)
      if (s.kind === 'charge') return { known: (await db.transfers.get(transferId(id)))?.deletedAt === null, same: [] }
      const known = await db.inboxItems.get(id)
      const tx = known?.transactionId ? await db.transactions.get(known.transactionId) : undefined
      const same = await db.transactions.where('date').equals(s.date).filter((t) => t.deletedAt === null && t.type === 'expense' && t.amount === s.amount).toArray()
      const numbered = new Set((await db.inboxItems.where('date').equals(s.date).toArray()).filter((i) => i.source === 'paypay-notice' && /^\d{15,}$/.test(i.sourceKey)).map((i) => i.transactionId))
      return { known: tx?.deletedAt === null, same: same.filter((t) => !numbered.has(t.id)) }
    },

    /** PayPay の取引の画面を登録する。mergeId を渡すと、新しく作らずにその支払いへまとめる */
    async recordPayPay(s: PayPayRecord, accountId: string | null, categoryId: string, mergeId: string | null): Promise<void> {
      await db.transaction('rw', allTables, async () => {
        const id = payPayId(s)
        const at = Math.min(s.at ?? clock(), clock())
        const accounts = await db.accounts.toArray()
        if (s.kind === 'charge') {
          const to = accounts.find((a) => a.id === accountId)
          if (!to) throw new Error('チャージ先が見つかりません')
          const prev = await db.transfers.get(transferId(id))
          await db.transfers.put({
            id: transferId(id), date: s.date, amount: s.amount, toAccountId: to.id, sourceAccountId: 'manual', memo: 'チャージ',
            fromAccountId: to.linkedAccountId ? settle(to.linkedAccountId, accounts).accountId : null,
            // 残高を入れた時刻との前後を比べるため、初めて記録するときは取引の時刻を使う
            updatedAt: prev ? after(prev.updatedAt) : at, deletedAt: null,
          })
          return
        }
        const item: InboxItem = {
          id, source: 'paypay-notice', sourceKey: payPayKey(s), date: s.date, amount: s.amount, type: 'expense', merchant: s.merchant, suggestedCategoryId: categoryId,
          status: 'pending', mergedInto: null, transactionId: null, groupId: null, rawText: '', updatedAt: after((await db.inboxItems.get(id))?.updatedAt),
          ...(accountId && { accountId }),
        }
        const target = mergeId ? await db.transactions.get(mergeId) : undefined
        if (target) {
          await db.transactions.update(target.id, {
            categoryId, memo: target.memo || s.merchant, unconfirmed: false, updatedAt: after(target.updatedAt),
            ...(accountId && { viaAccountId: undefined, ...settle(accountId, accounts) }),
          })
          await db.inboxItems.put({ ...item, status: 'merged', transactionId: target.id })
        } else await accept(item, s.amount, categoryId, false, null, at)
        await learn(s.merchant, categoryId)
      })
    },

    /** 店名から推定した費目。覚えた店なら、その費目 */
    async categoryFor(merchant: string): Promise<string> {
      return (await resolveCategory(merchant)).categoryId
    },

    /** 確認待ちの記録を登録する */
    async acceptInboxItem(id: string, amount: number, categoryId: string): Promise<void> {
      await db.transaction('rw', allTables, async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status !== 'pending') return
        await accept(item, amount, categoryId, false)
        await learn(item.merchant, categoryId)
        if (item.reason === 'transfer') await settleSimilar(item)
      })
    },

    async ignoreInboxItem(id: string): Promise<void> {
      await db.transaction('rw', db.inboxItems, async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status === 'pending')
          await db.inboxItems.update(id, { status: 'ignored', rawText: '', updatedAt: after(item.updatedAt) })
      })
    },

    /** 自動でまとめた記録を、別の支払いとして登録し直す */
    async unmergeInboxItem(id: string): Promise<void> {
      await db.transaction('rw', noticeTables, async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status !== 'merged' || item.amount === null) return
        // 統合によって相手の取引に付けた口座を外す。残すと、カード別の集計で二重に数える
        const target = item.mergedInto ? await db.inboxItems.get(item.mergedInto) : undefined
        const used = item.accountId ?? (await noticeAccount(item.source))
        const own = used && settle(used, await db.accounts.toArray()).accountId
        if (target?.transactionId && own && target.accountId !== own && (await noticeAccount(target.source)) !== own) {
          const t = await db.transactions.get(target.transactionId)
          if (t?.accountId === own) await db.transactions.update(t.id, { accountId: undefined, viaAccountId: undefined, updatedAt: after(t.updatedAt) })
        }
        const { categoryId, learned } = await resolveCategory(item.merchant, item.type)
        await accept(item, item.amount, categoryId, !learned || lacksCard(item.source, item.accountId ?? (await noticeAccount(item.source))))
      })
    },

    /** 確認待ちの明細を、収支に含めない振替にする。相手の口座は次回から自動で適用する */
    async transferInboxItem(id: string, otherAccountId: string | null): Promise<void> {
      await db.transaction('rw', allTables, async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status !== 'pending' || item.source !== 'csv' || item.amount === null) return
        await recordTransfer(item, otherAccountId, await loadContext())
        const merchantKey = merchantKeyOf(item.merchant)
        if (!merchantKey) return
        const ruleId = merchantRuleId(merchantKey)
        const prev = await db.merchantRules.get(ruleId)
        await db.merchantRules.put({
          id: ruleId,
          merchantKey,
          categoryId: prev?.categoryId ?? '',
          transfer: { accountId: otherAccountId },
          updatedAt: after(prev?.updatedAt),
        })
        await settleSimilar(item)
      })
    },

    /** 振替を取り消し、元の明細を確認待ちに戻す */
    async undoTransfer(id: string): Promise<void> {
      await db.transaction('rw', allTables, async () => {
        const t = await db.transfers.get(id)
        if (!t || t.deletedAt !== null) return
        const now = after(t.updatedAt)
        await db.transfers.update(id, { deletedAt: now, updatedAt: now })
        for (const item of await db.inboxItems.filter((i) => i.transferId === id).toArray()) {
          const { transferId: _, ...rest } = item
          await db.inboxItems.put({ ...rest, status: 'pending', reason: 'transfer', updatedAt: after(item.updatedAt) })
          const rule = await db.merchantRules.get(merchantRuleId(merchantKeyOf(item.merchant)))
          if (!rule?.transfer) continue
          const { transfer: __, ...plain } = rule
          await db.merchantRules.put({ ...plain, updatedAt: after(rule.updatedAt) })
        }
      })
    },

    async saveAccount({ id = uuidv7(), ...input }: AccountInput): Promise<string> {
      return db.transaction('rw', db.accounts, db.transactions, async () => {
        const prev = await db.accounts.get(id)
        const next: Account = { format: null, lastImportedOn: null, ...prev, ...input, id, updatedAt: after(prev?.updatedAt), deletedAt: null }
        await db.accounts.put(next)
        // 結び付け先を後から決めたときは、それまでの記録も結び付け先の支払いにする
        if (prev && !prev.linkedAccountId && next.linkedAccountId) {
          const paid = settle(id, await db.accounts.toArray())
          if (paid.viaAccountId)
            for (const t of await db.transactions.filter((t) => t.accountId === id && t.deletedAt === null).toArray())
              await db.transactions.update(t.id, { accountId: paid.accountId, viaAccountId: t.viaAccountId ?? id, updatedAt: after(t.updatedAt) })
        }
        return id
      })
    },

    /** 残高型へのチャージを、支出に数えない振替として記録する */
    async addCharge(accountId: string, date: IsoDate, amount: number): Promise<void> {
      const a = await db.accounts.get(accountId)
      if (!a) throw new Error('支払い方法が見つかりません')
      const from = a.linkedAccountId ? settle(a.linkedAccountId, await db.accounts.toArray()).accountId : null
      await addManualTransfer(from, accountId, date, amount, 'チャージ')
    },

    /** 口座への入金を、収入に数えない振替として記録する。一覧にない口座 (家族の口座など) からは null */
    async addDeposit(fromAccountId: string | null, accountId: string, date: IsoDate, amount: number): Promise<void> {
      await addManualTransfer(fromAccountId, accountId, date, amount, '口座への入金')
    },

    /** カードの設定を保存する。通知の経路を割り当てたときは、記録済みの支払いにも適用する */
    async saveCard(accountId: string, card: CardSettings): Promise<void> {
      await db.transaction('rw', db.accounts, db.transactions, db.inboxItems, async () => {
        const account = await db.accounts.get(accountId)
        if (!account || account.deletedAt !== null) throw new Error('カードが見つかりません')
        const source = card.noticeSource
        if (source)
          for (const a of await db.accounts.filter((a) => a.id !== accountId && a.card?.noticeSource === source).toArray())
            await db.accounts.update(a.id, { card: { ...a.card!, noticeSource: null }, updatedAt: after(a.updatedAt) })
        await db.accounts.update(accountId, { card, updatedAt: after(account.updatedAt) })
        if (!source || account.card?.noticeSource === source) return
        for (const i of await db.inboxItems.filter((i) => i.source === source).toArray()) {
          if (i.status === 'accepted') await assignAccount(i.transactionId, accountId)
          if (i.status === 'merged' && i.mergedInto) await assignAccount((await db.inboxItems.get(i.mergedInto))?.transactionId, accountId)
        }
      })
    },

    async addCardBenefit(b: Pick<CardBenefit, 'accountId' | 'date' | 'name' | 'value'>): Promise<void> {
      await db.cardBenefits.add({ ...b, id: uuidv7(), updatedAt: clock(), deletedAt: null })
    },

    async deleteCardBenefit(id: string): Promise<void> {
      const now = after((await db.cardBenefits.get(id))?.updatedAt)
      await db.cardBenefits.update(id, { deletedAt: now, updatedAt: now })
    },

    /** fromMonth 以降の月の予算を決める。0 は予算なし */
    async saveBudget(fromMonth: YearMonth, amount: number): Promise<void> {
      const id = budgetId(fromMonth)
      const prev = await db.budgets.get(id)
      await db.budgets.put({ id, fromMonth, amount, updatedAt: after(prev?.updatedAt) })
    },

    async saveGoal(g: Pick<SavingGoal, 'name' | 'targetAmount' | 'currentAmount' | 'monthlyAmount' | 'icon'> & { id?: string }): Promise<void> {
      const id = g.id ?? uuidv7()
      const prev = await db.savingGoals.get(id)
      await db.savingGoals.put({ ...prev, ...g, id, updatedAt: after(prev?.updatedAt), deletedAt: null })
    },

    async deleteGoal(id: string): Promise<void> {
      const now = after((await db.savingGoals.get(id))?.updatedAt)
      await db.savingGoals.update(id, { deletedAt: now, updatedAt: now })
    },

    async saveLoan({ id = uuidv7(), ...l }: Omit<Loan, 'id' | 'updatedAt' | 'deletedAt'> & { id?: string }): Promise<string> {
      const prev = await db.loans.get(id)
      await db.loans.put({ ...l, id, updatedAt: after(prev?.updatedAt), deletedAt: null })
      return id
    },

    async deleteLoan(id: string): Promise<void> {
      const now = after((await db.loans.get(id))?.updatedAt)
      await db.loans.update(id, { deletedAt: now, updatedAt: now })
    },

    ownPayslips,

    /** 給与明細を保存する。収入に数えるのは差引支給額だけ。結び付いた収入が残っていれば income は使わない */
    async savePayslip({ id = uuidv7(), ...input }: PayslipInput, income: PayslipIncome): Promise<string> {
      return db.transaction('rw', [db.payslips, db.transactions, db.categories, db.accounts, db.recurringRules, db.inboxItems, db.meta], async () => {
        const prev = await db.payslips.get(id)
        const linked = prev?.transactionId ? await db.transactions.get(prev.transactionId) : undefined
        let transactionId: string | null = null
        if (linked?.deletedAt === null) {
          transactionId = linked.id
          // 銀行の明細で確かめた額や、履歴で直した額は変えない
          const fromBank = (await db.inboxItems.where('transactionId').equals(linked.id).count()) > 0
          const amount = input.net > 0 && linked.amount === prev!.net && !fromBank ? input.net : linked.amount
          const date = linked.date === prev!.payDate && !fromBank ? input.payDate : linked.date
          if (amount !== linked.amount || date !== linked.date) await db.transactions.update(linked.id, { amount, date, updatedAt: after(linked.updatedAt) })
        } else if (input.net > 0) transactionId = await payslipIncome(input, income)
        const member = prev?.member ?? (await db.meta.get('sync'))?.member
        await db.payslips.put({ ...input, id, ...(member !== undefined && { member }), transactionId, updatedAt: after(prev?.updatedAt), deletedAt: null })
        return id
      })
    },

    async deletePayslip(id: string, withIncome: boolean): Promise<void> {
      await db.transaction('rw', db.payslips, db.transactions, async () => {
        const p = await db.payslips.get(id)
        if (!p) return
        const now = after(p.updatedAt)
        await db.payslips.update(id, { deletedAt: now, updatedAt: now })
        const t = withIncome && p.transactionId ? await db.transactions.get(p.transactionId) : undefined
        if (t?.deletedAt !== null) return
        const at = after(t.updatedAt)
        await db.transactions.update(t.id, { deletedAt: at, updatedAt: at })
      })
    },

    /** 操作を 1 つのトランザクションで実行し、取り消しに使う記録を返す */
    async undoable(run: () => Promise<unknown>): Promise<Undo> {
      return db.transaction('rw', [...SYNC_KINDS.map((k) => db.table(k)), db.outbox, db.meta], async () => {
        const entries: Map<string, JournalEntry> = new Map()
        db.journal = { trans: Dexie.currentTransaction.idbtrans, entries }
        try {
          await run()
        } finally {
          db.journal = null
        }
        return [...entries.values()]
      })
    },

    /** 操作が変えたレコードだけを元に戻す。後から別の変更が入ったものは触らない */
    async undo(entries: Undo): Promise<void> {
      await db.transaction('rw', SYNC_KINDS.map((k) => db.table(k)), async () => {
        for (const e of entries) {
          const table = db.table<{ id: string; updatedAt: number }>(e.kind)
          const now = await table.get(e.id)
          if (!now || now.updatedAt !== e.updatedAt) continue
          const updatedAt = after(now.updatedAt)
          // 予算と店名の学習には削除がない。予算は前の月の額に戻し、学習はカテゴリを空にして無効にする
          const removed =
            e.kind === 'budgets' ? { ...now, amount: budgetFor(addMonths((now as unknown as Budget).fromMonth, -1), await db.budgets.toArray()) ?? 0 }
            : e.kind === 'merchantRules' ? { ...now, categoryId: '' }
            : { ...now, deletedAt: updatedAt }
          await table.put({ ...(e.before ?? removed), updatedAt })
        }
      })
    },

    /** 口座を一覧から外す。取り込んだ取引と振替は残す */
    async deleteAccount(id: string): Promise<void> {
      const now = after((await db.accounts.get(id))?.updatedAt)
      await db.accounts.update(id, { deletedAt: now, updatedAt: now })
    },

    async saveBalance(accountId: string, date: IsoDate, amount: number): Promise<void> {
      const id = balanceId(accountId, date)
      const prev = await db.balanceSnapshots.get(id)
      await db.balanceSnapshots.put({ id, accountId, date, amount, source: 'manual', updatedAt: after(prev?.updatedAt) })
    },

    /** 明細 CSV を取り込む。途中で失敗した場合は何も保存しない。取り込み済みの明細は変更しない */
    async importStatement(accountId: string, statement: Statement, format: StatementFormat, today: IsoDate): Promise<StatementSummary> {
      const out: StatementSummary = { accepted: 0, pending: 0, merged: 0, transfers: 0, known: 0, unreadable: statement.unreadable }
      await db.transaction('rw', allTables, async () => {
        const account = await db.accounts.get(accountId)
        if (!account || account.deletedAt !== null) throw new Error('口座が見つかりません')
        const ctx = await loadContext()
        for (const r of withKeys(accountId, statement.rows)) {
          const id = inboxId('csv', r.key)
          if (await db.inboxItems.get(id)) {
            out.known++
            continue
          }
          const type: TxType = r.direction === 'in' ? 'income' : 'expense'
          const item: InboxItem = {
            id,
            source: 'csv',
            sourceKey: r.key,
            date: r.date,
            amount: r.amount,
            type,
            merchant: r.description,
            suggestedCategoryId: (await resolveCategory(r.description, type)).categoryId,
            status: 'pending',
            mergedInto: null,
            transactionId: null,
            groupId: null,
            accountId,
            rawText: '',
            updatedAt: clock(),
          }
          out[await placeRow(item, account.kind, ctx)]++
        }
        const closing = closingBalance(statement.rows)
        if (closing) {
          const balance = balanceId(accountId, closing.date)
          const prev = await db.balanceSnapshots.get(balance)
          await db.balanceSnapshots.put({ id: balance, accountId, ...closing, source: 'csv', updatedAt: after(prev?.updatedAt) })
        }
        await db.accounts.update(accountId, { format, lastImportedOn: today, updatedAt: after(account.updatedAt) })
      })
      return out
    },

    async deleteTransaction(id: string): Promise<void> {
      const now = after((await db.transactions.get(id))?.updatedAt)
      await db.transactions.update(id, { deletedAt: now, updatedAt: now })
    },

    async saveCategory(c: Omit<Category, 'updatedAt' | 'deletedAt' | 'id'> & { id?: string }): Promise<string> {
      const id = c.id ?? uuidv7()
      await db.categories.put({ ...c, id, updatedAt: after((await db.categories.get(id))?.updatedAt), deletedAt: null })
      return id
    },

    /** 使用中 (未削除の取引・定期ルールが参照) のカテゴリは削除しない */
    async deleteCategory(id: string): Promise<boolean> {
      return db.transaction('rw', db.categories, db.transactions, db.recurringRules, async () => {
        const usedByTx = await db.transactions
          .where('categoryId')
          .equals(id)
          .filter((t) => t.deletedAt === null)
          .count()
        const usedByRule = await db.recurringRules
          .filter((r) => r.categoryId === id && r.deletedAt === null)
          .count()
        if (usedByTx + usedByRule > 0) return false
        const now = after((await db.categories.get(id))?.updatedAt)
        await db.categories.update(id, { deletedAt: now, updatedAt: now })
        return true
      })
    },

    async saveRecurringRule(
      r: Omit<RecurringRule, 'id' | 'updatedAt' | 'deletedAt' | 'lastGenerated'> & {
        id?: string
        lastGenerated?: RecurringRule['lastGenerated']
      },
    ): Promise<void> {
      const id = r.id ?? uuidv7()
      const prev = await db.recurringRules.get(id)
      await db.recurringRules.put({
        ...r,
        id,
        lastGenerated: maxMonth(r.lastGenerated ?? null, prev?.lastGenerated ?? null),
        updatedAt: after(prev?.updatedAt),
        deletedAt: null,
      })
    },

    async deleteRecurringRule(id: string): Promise<void> {
      const now = after((await db.recurringRules.get(id))?.updatedAt)
      await db.recurringRules.update(id, { deletedAt: now, updatedAt: now })
    },

    /** 起動時に呼ぶ。生成した取引件数を返す */
    async applyRecurring(today: IsoDate): Promise<number> {
      return db.transaction('rw', db.recurringRules, db.transactions, db.accounts, async () => {
        const rules = await db.recurringRules.toArray()
        const accounts = await db.accounts.toArray()
        const generated = generateRecurring(rules, today)
        const gen = { ...generated, transactions: generated.transactions.map((t) => (t.accountId ? { ...t, ...settle(t.accountId, accounts) } : t)) }
        const now = clock()
        // 相手の端末が生成した分は、削除済みを含めて作り直さない
        const existing = await db.transactions.bulkGet(gen.transactions.map((t) => t.id))
        const fresh = gen.transactions.filter((_, i) => !existing[i])
        // カードの通知や明細で先に記録された支払いは、定期取引として重ねて登録しない
        const recorded = await Promise.all(
          fresh.map(async (t) =>
            t.accountId !== undefined &&
            (await db.transactions
              .where('date')
              .between(addDays(t.date, -MERGE_WINDOW_DAYS), addDays(t.date, MERGE_WINDOW_DAYS), true, true)
              .filter((o) => !isRecurringId(o.id) && o.deletedAt === null && o.accountId === t.accountId && o.amount === t.amount && o.type === t.type)
              .count()) > 0,
          ),
        )
        const added = fresh.filter((_, i) => !recorded[i]).map((t) => ({ ...t, createdAt: now }))
        await db.transactions.bulkAdd(added)
        // updatedAt は変えない。自動生成が、相手によるルールの編集を上書きしないようにするため
        for (const [id, ym] of gen.lastGenerated) await db.recurringRules.update(id, { lastGenerated: ym })
        return added.length
      })
    },

    async exportBackup(): Promise<Backup> {
      const [transactions, categories, recurringRules, inboxItems, merchantRules, accounts, balanceSnapshots, transfers, budgets, cardBenefits, savingGoals, loans, payslips] = await Promise.all([
        db.transactions.toArray(),
        db.categories.toArray(),
        db.recurringRules.toArray(),
        db.inboxItems.toArray(),
        db.merchantRules.toArray(),
        db.accounts.toArray(),
        db.balanceSnapshots.toArray(),
        db.transfers.toArray(),
        db.budgets.toArray(),
        db.cardBenefits.toArray(),
        db.savingGoals.toArray(),
        db.loans.toArray(),
        ownPayslips(),
      ])
      return buildBackup(
        { transactions, categories, recurringRules, inboxItems, merchantRules, accounts, balanceSnapshots, transfers, budgets, cardBenefits, savingGoals, loans, payslips },
        clock(),
      )
    },

    async importBackup(b: Backup): Promise<ImportSummary> {
      const tables = [...allTables, db.recurringRules, db.budgets, db.cardBenefits, db.savingGoals, db.loans, db.payslips]
      return db.transaction('rw', tables, async () => {
        const apply = async <T extends { id: string; updatedAt: number }>(
          kind: SyncKind,
          table: { toArray(): Promise<T[]>; bulkPut(items: T[]): Promise<unknown> },
          incoming: T[],
        ) => {
          const { changed } = mergeById(await table.toArray(), incoming, (cur, inc) => mergeRecord(kind, cur, inc))
          await table.bulkPut(changed)
          return changed.length
        }
        await apply<InboxItem>('inboxItems', db.inboxItems, b.inboxItems)
        await apply<MerchantRule>('merchantRules', db.merchantRules, b.merchantRules)
        await apply<Account>('accounts', db.accounts, b.accounts)
        await apply<BalanceSnapshot>('balanceSnapshots', db.balanceSnapshots, b.balanceSnapshots)
        await apply<Transfer>('transfers', db.transfers, b.transfers)
        await apply<Budget>('budgets', db.budgets, b.budgets)
        await apply<CardBenefit>('cardBenefits', db.cardBenefits, b.cardBenefits)
        await apply<SavingGoal>('savingGoals', db.savingGoals, b.savingGoals)
        await apply<Loan>('loans', db.loans, b.loans)
        // ほかの人が書き出したファイルからは、給与明細を取り込まない
        const member = (await db.meta.get('sync'))?.member
        await apply<Payslip>('payslips', db.payslips, member === undefined ? b.payslips : b.payslips.filter((p) => (p.member ?? member) === member).map((p) => ({ ...p, member })))
        const by = await createdBy()
        return {
          transactions: await apply<Transaction>(
            'transactions',
            db.transactions,
            b.transactions.map((t) => (isRecurringId(t.id) ? t : { ...by, ...t })),
          ),
          categories: await apply<Category>('categories', db.categories, b.categories),
          recurringRules: await apply<RecurringRule>('recurringRules', db.recurringRules, b.recurringRules),
        }
      })
    },
  }
}

export type Repository = ReturnType<typeof createRepository>
