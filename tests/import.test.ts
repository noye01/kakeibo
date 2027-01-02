import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository, type Repository } from '../src/db/repository'
import { parseBackup } from '../src/domain/backup'
import type { StatementRow } from '../src/domain/statement'

let db: KakeiboDB
let repo: Repository
let bank: string
let card: string
let now = 1000

beforeEach(async () => {
  db = new KakeiboDB(`import-${Math.random()}`)
  repo = createRepository(db, () => ++now)
  bank = await repo.saveAccount({ kind: 'bank', name: 'テスト銀行' })
  card = await repo.saveAccount({ kind: 'card', name: 'テストカード' })
})
afterEach(() => db.delete())

const row = (date: string, description: string, amount: number, extra: Partial<StatementRow> = {}): StatementRow => ({
  date, description, amount, direction: 'out', balance: null, ...extra,
})
const format = { headerKey: 'h', columns: { date: 0, description: 1, out: 2, in: null, signed: null, balance: null } }
const load = (account: string, ...rows: StatementRow[]) => repo.importStatement(account, { rows, unreadable: 0 }, format, '2026-12-28')
const alive = async () => (await db.transactions.toArray()).filter((t) => t.deletedAt === null)
const pending = () => db.inboxItems.where('status').equals('pending').toArray()

const vpass = (id: string, day: string, amount: number, shop: string) => ({
  id, packageName: 'com.smbc_card.vpass', title: 'ご利用のお知らせ',
  text: `ご利用日時:2026/12/${day} 12:00\nご利用先:${shop}\nご利用金額:${amount}円`, postedAt: Date.parse(`2026-12-${day}T03:00:00Z`),
})

describe('明細 CSV の取り込み', () => {
  it('同じファイルを再度取り込んでも増えない', async () => {
    const rows = [row('2026-12-01', 'テスト書店', 500), row('2026-12-01', 'テスト書店', 500)]
    expect(await load(card, ...rows)).toMatchObject({ accepted: 2, known: 0 })
    expect(await load(card, ...rows)).toMatchObject({ accepted: 0, known: 2 })
    expect(await alive()).toHaveLength(2)
  })

  it('通知で記録済みのカード払いは統合し、不足分だけを追加する', async () => {
    await repo.ingestNotices([vpass('1', '01', 500, 'テスト書店'), vpass('2', '02', 500, 'テスト書店')])
    const r = await load(card, row('2026-12-01', 'テスト書店', 500), row('2026-12-02', 'テスト書店', 500), row('2026-12-03', 'テスト書店', 500))
    expect(r).toMatchObject({ merged: 2, accepted: 1, pending: 0 })
    expect((await alive()).every((t) => t.accountId === card)).toBe(true)
  })

  it('手入力・定期取引と統合し、別の支払いとして戻せる', async () => {
    await repo.addTransaction({ date: '2026-12-25', type: 'expense', amount: 80000, categoryId: 'cat-housing', memo: '家賃' })
    expect(await load(bank, row('2026-12-27', 'テスト不動産', 80000))).toMatchObject({ merged: 1 })
    expect(await alive()).toHaveLength(1)
    const [item] = await db.inboxItems.toArray()
    await repo.unmergeInboxItem(item!.id)
    expect(await alive()).toHaveLength(2)
  })

  it('同じ日に内容の異なる候補があれば確認待ちにする', async () => {
    for (const memo of ['A', 'B']) await repo.addTransaction({ date: '2026-12-01', type: 'expense', amount: 500, categoryId: 'cat-food', memo })
    expect(await load(card, row('2026-12-01', 'テスト書店', 500))).toMatchObject({ pending: 1 })
    expect((await pending())[0]!.reason).toBe('duplicate')
  })

  it('銀行の出金を、金額が同じだけのカード払いと統合しない', async () => {
    await repo.ingestNotices([vpass('1', '01', 500, 'VISA加盟店')])
    expect(await load(bank, row('2026-12-01', 'テスト商店', 500))).toMatchObject({ accepted: 1, merged: 0 })
  })

  it('名前が一致する口座への移動は振替にし、収支に含めない', async () => {
    expect(await load(bank, row('2026-12-26', 'テストカード(カ', 30000))).toMatchObject({ transfers: 1 })
    expect(await alive()).toHaveLength(0)
    expect((await db.transfers.toArray())[0]).toMatchObject({ fromAccountId: bank, toAccountId: card, amount: 30000 })
  })

  it('判定できない明細は確認待ちにし、1 件決めると同じ摘要と次回に適用する', async () => {
    const r = await load(bank, row('2026-10-26', 'ホカノカード', 100), row('2026-11-26', 'ホカノカード', 200))
    expect(r).toMatchObject({ pending: 2, accepted: 0 })
    await repo.transferInboxItem((await pending())[0]!.id, card)
    expect(await pending()).toHaveLength(0)
    expect(await load(bank, row('2026-12-26', 'ホカノカード', 300))).toMatchObject({ transfers: 1 })
    expect(await db.transfers.count()).toBe(3)

    await repo.undoTransfer((await db.transfers.toArray())[0]!.id)
    expect(await pending()).toHaveLength(1)
    expect(await load(bank, row('2027-01-26', 'ホカノカード', 400))).toMatchObject({ pending: 1 })
  })

  it('支出と決めた摘要は、次回から支出にする', async () => {
    await load(bank, row('2026-11-01', '振込 テスト管理組合', 100), row('2026-12-01', '振込 テスト管理組合', 200))
    await repo.acceptInboxItem((await pending())[0]!.id, 100, 'cat-housing')
    expect((await alive()).map((t) => t.categoryId)).toEqual(['cat-housing', 'cat-housing'])
  })

  it('両方の口座の明細に載る移動は 1 件の振替にする', async () => {
    const other = await repo.saveAccount({ kind: 'bank', name: 'サンプル銀行' })
    await load(bank, row('2026-12-10', '振込 サンプル銀行', 5000))
    await load(other, row('2026-12-11', '振込 テスト銀行', 5000, { direction: 'in' }))
    expect(await db.transfers.count()).toBe(1)
  })

  it('入金は収入カテゴリで登録し、給与を見分ける', async () => {
    await load(bank, row('2026-12-25', '給与振込 テスト社', 300000, { direction: 'in' }), row('2026-12-26', 'リソク', 3, { direction: 'in' }))
    expect((await alive()).map((t) => [t.type, t.categoryId]).sort()).toEqual([['income', 'cat-other-in'], ['income', 'cat-salary']])
  })

  it('残高と形式を保存し、バックアップで移せる', async () => {
    await load(bank, row('2026-12-01', 'テスト商店', 100, { balance: 900 }))
    expect(await db.balanceSnapshots.toArray()).toMatchObject([{ accountId: bank, date: '2026-12-01', amount: 900, source: 'csv' }])
    expect(await db.accounts.get(bank)).toMatchObject({ format, lastImportedOn: '2026-12-28' })

    const { backup, rejected } = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(rejected).toBe(0)
    const other = new KakeiboDB(`import-other-${Math.random()}`)
    await createRepository(other).importBackup(backup)
    expect([await other.accounts.count(), await other.balanceSnapshots.count()]).toEqual([2, 1])
    await other.delete()
  })
})
