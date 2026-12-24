import { v7 as uuidv7 } from 'uuid'
import { buildBackup, mergeById, type Backup } from '../domain/backup'
import { generateRecurring } from '../domain/recurring'
import type { Category, IsoDate, RecurringRule, Transaction, TxType } from '../domain/types'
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

export const createRepository = (db: KakeiboDB, clock: () => number = Date.now) => ({
  async addTransaction(input: TxInput): Promise<string> {
    const now = clock()
    const id = uuidv7()
    await db.transactions.add({ ...input, id, createdAt: now, updatedAt: now, deletedAt: null })
    return id
  },

  async updateTransaction(id: string, input: TxInput): Promise<void> {
    await db.transactions.update(id, { ...input, updatedAt: clock() })
  },

  async deleteTransaction(id: string): Promise<void> {
    const now = clock()
    await db.transactions.update(id, { deletedAt: now, updatedAt: now })
  },

  async saveCategory(c: Omit<Category, 'updatedAt' | 'deletedAt' | 'id'> & { id?: string }): Promise<string> {
    const id = c.id ?? uuidv7()
    await db.categories.put({ ...c, id, updatedAt: clock(), deletedAt: null })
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
      const now = clock()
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
    await db.recurringRules.put({
      ...r,
      id: r.id ?? uuidv7(),
      lastGenerated: r.lastGenerated ?? null,
      updatedAt: clock(),
      deletedAt: null,
    })
  },

  async deleteRecurringRule(id: string): Promise<void> {
    const now = clock()
    await db.recurringRules.update(id, { deletedAt: now, updatedAt: now })
  },

  /** 起動時に呼ぶ。生成した取引件数を返す */
  async applyRecurring(today: IsoDate): Promise<number> {
    return db.transaction('rw', db.recurringRules, db.transactions, async () => {
      const rules = await db.recurringRules.toArray()
      const gen = generateRecurring(rules, today)
      const now = clock()
      await db.transactions.bulkAdd(
        gen.transactions.map((t) => ({ ...t, id: uuidv7(), createdAt: now, updatedAt: now })),
      )
      for (const [id, ym] of gen.lastGenerated)
        await db.recurringRules.update(id, { lastGenerated: ym, updatedAt: now })
      return gen.transactions.length
    })
  },

  async exportBackup(): Promise<Backup> {
    const [transactions, categories, recurringRules] = await Promise.all([
      db.transactions.toArray(),
      db.categories.toArray(),
      db.recurringRules.toArray(),
    ])
    return buildBackup({ transactions, categories, recurringRules }, clock())
  },

  async importBackup(b: Backup): Promise<ImportSummary> {
    return db.transaction('rw', db.transactions, db.categories, db.recurringRules, async () => {
      const apply = async <T extends { id: string; updatedAt: number }>(
        table: { toArray(): Promise<T[]>; bulkPut(items: T[]): Promise<unknown> },
        incoming: T[],
      ) => {
        const { changed } = mergeById(await table.toArray(), incoming)
        await table.bulkPut(changed)
        return changed.length
      }
      return {
        transactions: await apply<Transaction>(db.transactions, b.transactions),
        categories: await apply<Category>(db.categories, b.categories),
        recurringRules: await apply<RecurringRule>(db.recurringRules, b.recurringRules),
      }
    })
  },
})

export type Repository = ReturnType<typeof createRepository>
