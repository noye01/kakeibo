import Dexie, { type DBCore, type DBCoreMutateRequest, type EntityTable, type Table } from 'dexie'
import { defaultCategories } from '../domain/defaults'
import { SYNC_KINDS, type SyncKind } from '../domain/sync'
import type { Account, BalanceSnapshot, Budget, CardBenefit, Category, InboxItem, Loan, MerchantRule, Payslip, RecurringRule, SavingGoal, Transaction, Transfer } from '../domain/types'

/** 未送信の変更があるレコード。内容は送信時に各テーブルから読む */
export interface OutboxEntry {
  kind: SyncKind
  id: string
}

/** 家計簿サーバーとの同期の状態。端末を登録するまで存在しない */
export interface SyncState {
  key: 'sync'
  /** 初回の同期が済むまで null */
  serverId: string | null
  cursor: number
  /** この端末の利用者名 */
  member: string
  lastSyncAt: number | null
  /** サーバー側で登録が取り消された */
  revoked: boolean
}

const isSynced = (table: string): table is SyncKind => (SYNC_KINDS as readonly string[]).includes(table)

/** 取り消しに使う、1 回の操作が変えたレコードの記録 */
export interface JournalEntry {
  kind: SyncKind
  id: string
  /** 操作の前の内容。操作で作ったものは undefined */
  before: Stored | undefined
  /** 操作の後の updatedAt。これと違えば、後から別の変更が入っている */
  updatedAt: number
}
type Stored = { id: string; updatedAt: number; deletedAt?: number | null }
export interface Journal {
  /** 記録する対象の IndexedDB トランザクション。同時に走る同期の書き込みを含めないため */
  trans: unknown
  entries: Map<string, JournalEntry>
}

/** 同期対象への書き込みを、書き込みと同じトランザクションで outbox に記録する */
const recordChanges = (journal: () => Journal | null) => (down: DBCore) => ({
  transaction: ((stores, mode, options) =>
    down.transaction(
      mode === 'readwrite' && stores.some(isSynced) ? [...new Set([...stores, 'outbox'])] : stores,
      mode,
      options,
    )) satisfies DBCore['transaction'],
  table: (name: string) => {
    const table = down.table(name)
    if (!isSynced(name)) return table
    return {
      ...table,
      mutate: async (req: DBCoreMutateRequest) => {
        const log = journal()
        if (log?.trans === req.trans && (req.type === 'add' || req.type === 'put')) {
          const values = req.values as Stored[]
          const before = (await table.getMany({ trans: req.trans, keys: values.map((v) => v.id) })) as Array<Stored | undefined>
          values.forEach((v, i) => {
            const key = `${name}/${v.id}`
            const prev = log.entries.get(key)
            log.entries.set(key, { kind: name, id: v.id, before: prev ? prev.before : before[i], updatedAt: v.updatedAt })
          })
        }
        const res = await table.mutate(req)
        if ((req.type === 'add' || req.type === 'put') && req.values.length > 0)
          await down.table('outbox').mutate({
            type: 'put',
            trans: req.trans,
            values: (req.values as Array<{ id: string }>).map(({ id }) => ({ kind: name, id })),
          })
        return res
      },
    }
  },
})

export class KakeiboDB extends Dexie {
  transactions!: EntityTable<Transaction, 'id'>
  categories!: EntityTable<Category, 'id'>
  recurringRules!: EntityTable<RecurringRule, 'id'>
  inboxItems!: EntityTable<InboxItem, 'id'>
  merchantRules!: EntityTable<MerchantRule, 'id'>
  accounts!: EntityTable<Account, 'id'>
  balanceSnapshots!: EntityTable<BalanceSnapshot, 'id'>
  transfers!: EntityTable<Transfer, 'id'>
  budgets!: EntityTable<Budget, 'id'>
  cardBenefits!: EntityTable<CardBenefit, 'id'>
  savingGoals!: EntityTable<SavingGoal, 'id'>
  loans!: EntityTable<Loan, 'id'>
  payslips!: EntityTable<Payslip, 'id'>
  outbox!: Table<OutboxEntry, [SyncKind, string]>
  meta!: EntityTable<SyncState, 'key'>
  /** 取り消せる操作の実行中だけ持つ */
  journal: Journal | null = null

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
    this.version(3).stores({ outbox: '[kind+id]', meta: 'key' })
    this.version(4).stores({ accounts: 'id', balanceSnapshots: 'id, accountId', transfers: 'id, date' })
    this.version(5).stores({ budgets: 'id', cardBenefits: 'id, accountId', savingGoals: 'id' })
    this.version(6).stores({ loans: 'id' })
    this.version(7).stores({ payslips: 'id' })
    this.use({ stack: 'dbcore', name: 'outbox', create: recordChanges(() => this.journal) })
    this.on('populate', (tx) => {
      tx.table('categories').bulkAdd(defaultCategories())
    })
  }
}

export const db = new KakeiboDB()
