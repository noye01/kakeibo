import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository } from '../src/db/repository'

let db: KakeiboDB
let now = 1000
const clock = () => ++now

beforeEach(async () => {
  db = new KakeiboDB(`test-${Math.random()}`)
  await db.open()
})
afterEach(async () => {
  await db.delete()
})

const input = { date: '2026-12-15', type: 'expense' as const, amount: 500, categoryId: 'cat-food', memo: '昼食' }

describe('repository', () => {
  it('初回起動で初期カテゴリを投入する', async () => {
    expect(await db.categories.count()).toBe(11)
  })

  it('追加・更新・論理削除', async () => {
    const repo = createRepository(db, clock)
    const id = await repo.addTransaction(input)
    await repo.updateTransaction(id, { ...input, amount: 700 })
    expect((await db.transactions.get(id))?.amount).toBe(700)
    await repo.deleteTransaction(id)
    const t = await db.transactions.get(id)
    expect(t?.deletedAt).not.toBeNull()
    expect(t?.updatedAt).toBe(t?.deletedAt)
  })

  it('使用中カテゴリは削除できない', async () => {
    const repo = createRepository(db, clock)
    await repo.addTransaction(input)
    expect(await repo.deleteCategory('cat-food')).toBe(false)
    expect(await repo.deleteCategory('cat-leisure')).toBe(true)
  })

  it('定期取引は二重生成しない', async () => {
    const repo = createRepository(db, clock)
    await repo.saveRecurringRule({ dayOfMonth: 1, type: 'expense', amount: 1000, categoryId: 'cat-telecom', memo: '携帯', active: true })
    expect(await repo.applyRecurring('2026-12-15')).toBe(1)
    expect(await repo.applyRecurring('2026-12-20')).toBe(0)
    expect(await repo.applyRecurring('2027-01-01')).toBe(1)
  })

  it('バックアップを別 DB へインポートし、再インポートで変化しない', async () => {
    const repo = createRepository(db, clock)
    await repo.addTransaction(input)
    const backup = await repo.exportBackup()

    const other = new KakeiboDB(`test-other-${Math.random()}`)
    await other.open()
    const repo2 = createRepository(other, clock)
    expect(await repo2.importBackup(backup)).toEqual({ transactions: 1, categories: 0, recurringRules: 0 })
    expect(await repo2.importBackup(backup)).toEqual({ transactions: 0, categories: 0, recurringRules: 0 })
    await other.delete()
  })
})
