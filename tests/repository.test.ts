import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository } from '../src/db/repository'
import { parseBackup } from '../src/domain/backup'
import type { RawNotice } from '../src/domain/notice'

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

describe('決済通知の自動記録', () => {
  const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime()
  const paypay = (no: string, amount: number, shop: string, postedAt = at(20)): RawNotice => ({
    id: no, packageName: 'jp.ne.paypay.android.app', title: '取引が完了しました',
    text: `金額:${amount}円\n店舗名:${shop}\n取引番号:${no}`, postedAt,
  })
  const card = (amount: number, shop: string, postedAt = at(20)): RawNotice => ({
    id: `c${postedAt}`, packageName: 'com.smbc_card.vpass', title: 'ご利用のお知らせ',
    text: `ご利用先:${shop}\n利用金額:${amount}円`, postedAt,
  })
  const txs = async () => (await db.transactions.toArray()).filter((t) => t.deletedAt === null)

  it('登録は 1 回だけで、推定したカテゴリは未確認になる', async () => {
    const repo = createRepository(db, clock)
    expect(await repo.ingestNotices([paypay('A1', 500, 'テストスーパー')])).toEqual({ accepted: 1, pending: 0, merged: 0 })
    expect(await repo.ingestNotices([paypay('A1', 500, 'テストスーパー')])).toEqual({ accepted: 0, pending: 0, merged: 0 })
    expect(await txs()).toMatchObject([{ amount: 500, categoryId: 'cat-food', memo: 'テストスーパー', unconfirmed: true, date: '2026-12-20' }])
  })

  it('削除した取引は、同じ通知を再び受け取っても復活しない', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, '店')])
    await repo.deleteTransaction((await txs())[0]!.id)
    await repo.ingestNotices([paypay('A1', 500, '店')])
    expect(await txs()).toEqual([])
  })

  it('カテゴリの修正を同じ店の未確認分と次回以降に適用する', async () => {
    const repo = createRepository(db, clock)
    await repo.saveAccount({ kind: 'emoney', name: 'PayPay' })
    const paypay = (no: string, amount: number, shop: string): RawNotice => ({
      id: no, packageName: 'jp.ne.paypay.android.app', title: '取引が完了しました', text: `金額:${amount}円\n店舗名:${shop}\n支払い方法:PayPay残高\n取引番号:${no}`, postedAt: at(20),
    })
    await repo.ingestNotices([paypay('A1', 500, '謎の店 本店'), paypay('A2', 600, '謎の店 駅前店')])
    const first = (await txs()).find((t) => t.amount === 500)!
    await repo.updateTransaction(first.id, { ...input, amount: 500, memo: first.memo, categoryId: 'cat-leisure' })
    await repo.ingestNotices([paypay('A3', 700, '謎の店 南店')])
    expect((await txs()).map((t) => [t.categoryId, t.unconfirmed])).toEqual(Array(3).fill(['cat-leisure', false]))
  })

  it('別の経路で届いた同じ支払いを 1 件にまとめ、元に戻せる', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, 'テストカフェ')])
    expect(await repo.ingestNotices([card(500, 'PAYPAY*テストカフェ', at(22))])).toMatchObject({ merged: 1 })
    expect(await txs()).toHaveLength(1)
    const merged = (await db.inboxItems.where('status').equals('merged').first())!
    await repo.unmergeInboxItem(merged.id)
    expect(await txs()).toHaveLength(2)
  })

  it('店名が違う、または 3 日を超えて離れた支払いはまとめない', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, 'テストカフェ')])
    await repo.ingestNotices([card(500, '別の書店', at(20, 13)), card(500, 'テストカフェ', at(26))])
    expect(await txs()).toHaveLength(3)
  })

  it('まとめる相手が複数あれば確認待ちにする', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, '店甲'), paypay('A2', 500, '店乙', at(21))])
    expect(await repo.ingestNotices([card(500, 'Visa加盟店', at(21, 15))])).toMatchObject({ pending: 1 })
  })

  it('同額の支払いが両方の経路で 2 回ずつ届いても 2 件になる', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, '店', at(20)), card(500, '店', at(20, 13)), paypay('A2', 500, '店', at(20, 14)), card(500, '店', at(20, 15))])
    expect(await txs()).toHaveLength(2)
  })

  it('金額を読み取れない通知は確認待ちにし、登録か除外を選べる', async () => {
    const repo = createRepository(db, clock)
    const unclear = (id: string): RawNotice => ({ id, packageName: 'jp.ne.paypay.android.app', title: 'PayPay', text: '支払いが完了しました', postedAt: at(Number(id)) })
    await repo.ingestNotices([unclear('1'), unclear('2')])
    const [a, b] = await db.inboxItems.orderBy('date').toArray()
    await repo.acceptInboxItem(a!.id, 800, 'cat-food')
    await repo.ignoreInboxItem(b!.id)
    expect(await txs()).toMatchObject([{ amount: 800, unconfirmed: false }])
    expect((await db.inboxItems.toArray()).map((i) => i.rawText)).toEqual(['', ''])
  })

  it('推定先のカテゴリが削除済みなら「その他」にする', async () => {
    const repo = createRepository(db, clock)
    await repo.deleteCategory('cat-food')
    await repo.ingestNotices([paypay('A1', 500, 'テストスーパー')])
    expect((await txs())[0]?.categoryId).toBe('cat-other-ex')
  })

  it('編集時の updatedAt は、端末の時計が戻っても前の値より大きい', async () => {
    const id = await createRepository(db, () => 5000).addTransaction(input)
    await createRepository(db, () => 100).updateTransaction(id, { ...input, amount: 1 })
    expect((await db.transactions.get(id))?.updatedAt).toBe(5001)
  })

  it('バックアップに自動記録と学習内容を含み、取り込み先でも二重登録しない', async () => {
    const repo = createRepository(db, clock)
    await repo.ingestNotices([paypay('A1', 500, 'テスト店')])
    await repo.confirmTransactions([(await txs())[0]!.id])
    const { backup, rejected } = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(rejected).toBe(0)
    const other = new KakeiboDB(`test-other-${Math.random()}`)
    const repo2 = createRepository(other, clock)
    await repo2.importBackup(backup)
    expect(await repo2.ingestNotices([paypay('A1', 500, 'テスト店')])).toMatchObject({ accepted: 0 })
    expect(await other.merchantRules.count()).toBe(1)
    await other.delete()
  })
})
