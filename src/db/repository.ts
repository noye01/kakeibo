import { v7 as uuidv7 } from 'uuid'
import { buildBackup, mergeById, type Backup } from '../domain/backup'
import { generateRecurring, isRecurringId } from '../domain/recurring'
import { maxMonth, mergeRecord, type SyncKind } from '../domain/sync'
import {
  findSamePayment,
  guessCategory,
  FALLBACK_CATEGORY,
  inboxId,
  inboxTransactionId,
  merchantKeyOf,
  merchantRuleId,
} from '../domain/merchant'
import { parseNotice, type RawNotice } from '../domain/notice'
import type { Category, InboxItem, IsoDate, MerchantRule, RecurringRule, Transaction, TxType } from '../domain/types'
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

export const createRepository = (db: KakeiboDB, clock: () => number = Date.now) => {
  /** 端末の時計が戻っていても、編集後の updatedAt が必ず前の値より大きくなるようにする */
  const after = (prev: number | undefined) => Math.max(clock(), (prev ?? 0) + 1)

  /** 入力者として記録する、この端末の利用者名 */
  const createdBy = async (): Promise<Pick<Transaction, 'createdBy'>> => {
    const member = (await db.meta.get('sync'))?.member
    return member ? { createdBy: member } : {}
  }

  /** 使用できるカテゴリを返す。削除済みなら「その他」、それも無ければ先頭の支出カテゴリ */
  const usableCategory = async (id: string): Promise<string> => {
    const alive = (await db.categories.toArray()).filter((c) => c.deletedAt === null && c.type === 'expense')
    const pick = alive.find((c) => c.id === id) ?? alive.find((c) => c.id === FALLBACK_CATEGORY)
    return (pick ?? alive.sort((a, b) => a.sortOrder - b.sortOrder)[0])?.id ?? id
  }

  const resolveCategory = async (merchant: string): Promise<{ categoryId: string; learned: boolean }> => {
    const key = merchantKeyOf(merchant)
    const rule = key ? await db.merchantRules.get(merchantRuleId(key)) : undefined
    if (rule) {
      const c = await db.categories.get(rule.categoryId)
      if (c && c.deletedAt === null) return { categoryId: c.id, learned: true }
    }
    return { categoryId: await usableCategory(guessCategory(key)), learned: false }
  }

  /** 店名とカテゴリの対応を記憶し、同じ店の未確認の取引にも適用する */
  const learn = async (merchant: string, categoryId: string): Promise<void> => {
    const merchantKey = merchantKeyOf(merchant)
    if (!merchantKey) return
    const id = merchantRuleId(merchantKey)
    const prev = await db.merchantRules.get(id)
    if (prev?.categoryId !== categoryId)
      await db.merchantRules.put({ id, merchantKey, categoryId, updatedAt: after(prev?.updatedAt) })
    const same = await db.inboxItems
      .where('status')
      .equals('accepted')
      .filter((i) => i.transactionId !== null && merchantKeyOf(i.merchant) === merchantKey)
      .toArray()
    for (const t of await db.transactions.bulkGet(same.map((i) => i.transactionId!)))
      if (t?.unconfirmed && t.deletedAt === null)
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
    })
    await db.inboxItems.put({
      ...item,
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

  return {
    async addTransaction(input: TxInput): Promise<string> {
      const now = clock()
      const id = uuidv7()
      await db.transactions.add({ ...input, id, createdAt: now, updatedAt: now, deletedAt: null, ...(await createdBy()) })
      return id
    },

    async updateTransaction(id: string, input: TxInput): Promise<void> {
      await db.transaction('rw', db.transactions, db.inboxItems, db.merchantRules, async () => {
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
      await db.transaction('rw', db.transactions, db.inboxItems, db.merchantRules, async () => {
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
      await db.transaction('rw', [db.transactions, db.inboxItems, db.merchantRules, db.meta], async () => {
        const item = await db.inboxItems.get(id)
        if (item?.status !== 'pending') return
        await accept(item, amount, categoryId, false)
        await learn(item.merchant, categoryId)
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
        const { categoryId, learned } = await resolveCategory(item.merchant)
        await accept(item, item.amount, categoryId, !learned)
      })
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
      const [transactions, categories, recurringRules, inboxItems, merchantRules] = await Promise.all([
        db.transactions.toArray(),
        db.categories.toArray(),
        db.recurringRules.toArray(),
        db.inboxItems.toArray(),
        db.merchantRules.toArray(),
      ])
      return buildBackup({ transactions, categories, recurringRules, inboxItems, merchantRules }, clock())
    },

    async importBackup(b: Backup): Promise<ImportSummary> {
      const tables = [db.transactions, db.categories, db.recurringRules, db.inboxItems, db.merchantRules, db.meta]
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
