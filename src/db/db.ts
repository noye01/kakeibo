import Dexie, { type EntityTable } from 'dexie'
import { defaultCategories } from '../domain/defaults'
import type { Category, RecurringRule, Transaction } from '../domain/types'

export class KakeiboDB extends Dexie {
  transactions!: EntityTable<Transaction, 'id'>
  categories!: EntityTable<Category, 'id'>
  recurringRules!: EntityTable<RecurringRule, 'id'>

  constructor(name = 'kakeibo') {
    super(name)
    // スキーマ変更時は version(2) を追加し upgrade() で移行する
    this.version(1).stores({
      transactions: 'id, date, categoryId, updatedAt',
      categories: 'id, sortOrder',
      recurringRules: 'id',
    })
    this.on('populate', (tx) => {
      tx.table('categories').bulkAdd(defaultCategories())
    })
  }
}

export const db = new KakeiboDB()

/** ブラウザにストレージの永続化を要求する (iOS のホーム画面アプリ以外での削除対策) */
export const requestPersistentStorage = async (): Promise<boolean> => {
  if (!navigator.storage?.persist) return false
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}
