import Dexie, { type EntityTable } from 'dexie'
import { defaultCategories } from '../domain/defaults'
import type { Category, InboxItem, MerchantRule, RecurringRule, Transaction } from '../domain/types'

export class KakeiboDB extends Dexie {
  transactions!: EntityTable<Transaction, 'id'>
  categories!: EntityTable<Category, 'id'>
  recurringRules!: EntityTable<RecurringRule, 'id'>
  inboxItems!: EntityTable<InboxItem, 'id'>
  merchantRules!: EntityTable<MerchantRule, 'id'>

  constructor(name = 'kakeibo') {
    super(name)
    // スキーマ変更時は version を追加し、既存データの変換が要る場合は upgrade() で移行する
    this.version(1).stores({
      transactions: 'id, date, categoryId, updatedAt',
      categories: 'id, sortOrder',
      recurringRules: 'id',
    })
    this.version(2).stores({
      inboxItems: 'id, status, date, transactionId',
      merchantRules: 'id',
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
