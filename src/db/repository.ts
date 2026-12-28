import { v7 as uuidv7 } from 'uuid'
import { buildBackup, mergeById, type Backup } from '../domain/backup'
import { generateRecurring, isRecurringId } from '../domain/recurring'
import { maxMonth, mergeRecord, type SyncKind } from '../domain/sync'
import {
  balanceId,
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
import { parseNotice, type RawNotice } from '../domain/notice'
import { closingBalance, isSalary, mayBeTransfer, withKeys, type Statement } from '../domain/statement'
import type {
  Account,
  AccountKind,
  BalanceSnapshot,
  Category,
  InboxItem,
  IsoDate,
  MerchantRule,
  RecurringRule,
  StatementFormat,
  Transaction,
  Transfer,
  TxType,
} from '../domain/types'
import type { KakeiboDB } from './db'

export interface TxInput {
  date: IsoDate
  type: TxType
  amount: number
  categoryId: string
  memo: string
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

/** 取り込み 1 回の間に使う、照合相手の索引 */
interface MatchContext {
  accounts: Account[]
  items: Map<number, InboxItem[]>
  transactions: Map<number, Transaction[]>
  /** 自動記録と結び付いている取引 */
  linked: Set<string>
  transfers: Transfer[]
}

const FALLBACK_INCOME = 'cat-other-in'
const SALARY_CATEGORY = 'cat-salary'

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
    for (const t of await db.transactions.bulkGet(same.map((i) => i.transactionId!)))
      if (t?.unconfirmed && t.deletedAt === null && t.type === type)
        await db.transactions.update(t.id, { categoryId, unconfirmed: false, updatedAt: after(t.updatedAt) })
  }

  /** 記録を取引として登録する。取引 ID は記録の ID から決まるため、2 台で処理しても 1 件に収束する */
  const accept = async (item: InboxItem, amount: number, categoryId: string, unconfirmed: boolean): Promise<void> => {
    const id = inboxTransactionId(item.id)
    const prev = await db.transactions.get(id)
    await db.transactions.put({
      id,
      date: item.date,
      type: item.type,
      amount,
      categoryId,
      memo: item.merchant,
      createdAt: prev?.createdAt ?? clock(),
      ...(prev ? prev.createdBy !== undefined && { createdBy: prev.createdBy } : await createdBy()),
      updatedAt: after(prev?.updatedAt),
      deletedAt: null,
      unconfirmed,
      ...(item.accountId && { accountId: item.accountId }),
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

  /** 明細 1 件を、振替・既存の取引への統合・新しい取引・確認待ちのいずれかにする */
  const placeRow = async (item: InboxItem, kind: AccountKind, ctx: MatchContext): Promise<keyof StatementSummary> => {
    const key = merchantKeyOf(item.merchant)
    const rule = key ? await db.merchantRules.get(merchantRuleId(key)) : undefined
    const hold = async (reason: InboxItem['reason']) => {
      await db.inboxItems.put({ ...item, status: 'pending', reason })
      return 'pending' as const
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

    // 銀行の明細に載るのは口座から直接払ったものだけなので、カードや PayPay の通知とは照合しない
    const pool = (ctx.items.get(item.amount!) ?? []).filter(
      (i) => i.id !== item.id && i.type === item.type && (kind === 'card' || i.source === 'smbc-bank-notice'),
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
      if (target && !target.accountId)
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

  return {
    async addTransaction(input: TxInput): Promise<string> {
      const now = clock()
      const id = uuidv7()
      await db.transactions.add({ ...input, id, createdAt: now, updatedAt: now, deletedAt: null, ...(await createdBy()) })
      return id
    },

    async updateTransaction(id: string, input: TxInput): Promise<void> {
      await db.transaction('rw', db.transactions, db.categories, db.inboxItems, db.merchantRules, async () => {
        const prev = await db.transactions.get(id)
        if (!prev) return
        await db.transactions.update(id, {
          ...input,
          ...(prev.unconfirmed === undefined ? {} : { unconfirmed: false }),
          updatedAt: after(prev.updatedAt),
        })
        const item = await db.inboxItems.where('transactionId').equals(id).first()
        if (item && (prev.unconfirmed || prev.categoryId !== input.categoryId)) await learn(item.merchant, input.categoryId)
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
      await db.transaction('rw', [db.transactions, db.categories, db.inboxItems, db.merchantRules, db.meta], async () => {
        for (const n of [...notices].sort((a, b) => a.postedAt - b.postedAt)) {
          const p = parseNotice(n)
          if (!p) continue
          const id = inboxId(p.source, p.sourceKey)
          if (await db.inboxItems.get(id)) continue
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
          }
          if (p.amount === null) {
            await db.inboxItems.add(item)
            out.pending++
            continue
          }
          const same = findSamePayment(item, await db.inboxItems.toArray())
          if (same.length > 1) {
            await db.inboxItems.add(item)
            out.pending++
          } else if (same.length === 1) {
            await mergeInto(item, same[0]!)
            out.merged++
          } else {
            await accept(item, p.amount, categoryId, !learned)
            out.accepted++
          }
        }
      })
      return out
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
      await db.transaction('rw', [db.transactions, db.categories, db.inboxItems, db.merchantRules, db.meta], async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status !== 'merged' || item.amount === null) return
        const { categoryId, learned } = await resolveCategory(item.merchant, item.type)
        await accept(item, item.amount, categoryId, !learned)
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

    async saveAccount(a: { id?: string; kind: AccountKind; name: string }): Promise<string> {
      const id = a.id ?? uuidv7()
      const prev = await db.accounts.get(id)
      await db.accounts.put({
        id,
        kind: a.kind,
        name: a.name,
        format: prev?.format ?? null,
        lastImportedOn: prev?.lastImportedOn ?? null,
        updatedAt: after(prev?.updatedAt),
        deletedAt: null,
      })
      return id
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
      return db.transaction('rw', db.recurringRules, db.transactions, async () => {
        const rules = await db.recurringRules.toArray()
        const gen = generateRecurring(rules, today)
        const now = clock()
        // 相手の端末が生成した分は、削除済みを含めて作り直さない
        const existing = await db.transactions.bulkGet(gen.transactions.map((t) => t.id))
        const added = gen.transactions.filter((_, i) => !existing[i]).map((t) => ({ ...t, createdAt: now }))
        await db.transactions.bulkAdd(added)
        // updatedAt は変えない。自動生成が、相手によるルールの編集を上書きしないようにするため
        for (const [id, ym] of gen.lastGenerated) await db.recurringRules.update(id, { lastGenerated: ym })
        return added.length
      })
    },

    async exportBackup(): Promise<Backup> {
      const [transactions, categories, recurringRules, inboxItems, merchantRules, accounts, balanceSnapshots, transfers] = await Promise.all([
        db.transactions.toArray(),
        db.categories.toArray(),
        db.recurringRules.toArray(),
        db.inboxItems.toArray(),
        db.merchantRules.toArray(),
        db.accounts.toArray(),
        db.balanceSnapshots.toArray(),
        db.transfers.toArray(),
      ])
      return buildBackup(
        { transactions, categories, recurringRules, inboxItems, merchantRules, accounts, balanceSnapshots, transfers },
        clock(),
      )
    },

    async importBackup(b: Backup): Promise<ImportSummary> {
      const tables = [...allTables, db.recurringRules]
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
