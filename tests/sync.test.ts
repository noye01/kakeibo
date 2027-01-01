import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../server/store'
import { KakeiboDB } from '../src/db/db'
import { createRepository, type Repository } from '../src/db/repository'
import { DEFAULT_CARD } from '../src/domain/cards'
import { SYNC_KINDS, type SyncRequest } from '../src/domain/sync'
import { registerMember, syncAll, SyncError, type Send } from '../src/sync/engine'

let now = 1000
const clock = () => ++now
let store: Store

interface Phone {
  db: KakeiboDB
  repo: Repository
  send: Send
  sync: () => Promise<void>
}
const phones: Phone[] = []

const addPhone = async (member: string): Promise<Phone> => {
  const db = new KakeiboDB(`sync-${Math.random()}`)
  const { token } = store.addDevice(member, member)
  // 実際の通信と同じく、JSON を経由させる
  const send: Send = async (_path, body) => {
    const device = store.findDeviceByToken(token)
    if (!device) return { status: 401, body: {} }
    return { status: 200, body: JSON.parse(JSON.stringify(store.sync(device, JSON.parse(JSON.stringify(body)) as SyncRequest))) }
  }
  await registerMember(db, member)
  const phone = { db, repo: createRepository(db, clock), send, sync: () => syncAll(db, send, clock) }
  phones.push(phone)
  return phone
}

const dump = async ({ db }: Phone) =>
  Object.fromEntries(
    await Promise.all(
      [db.transactions, db.categories, db.recurringRules, db.inboxItems, db.merchantRules].map(async (t) => [t.name, await t.toArray()]),
    ),
  )

const input = { date: '2026-12-15', type: 'expense' as const, amount: 500, categoryId: 'cat-food', memo: '昼食' }
const rule = { dayOfMonth: 1, type: 'expense' as const, amount: 1000, categoryId: 'cat-telecom', memo: '携帯', active: true }

beforeEach(() => {
  store = new Store(':memory:', clock)
})
afterEach(async () => {
  for (const p of phones.splice(0)) await p.db.delete()
  store.close()
})

describe('同期', () => {
  it('登録前の入力も含めて 2 台が同じ内容になり、入力者が残る', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.db.meta.clear()
    const id = await a.repo.addTransaction(input)
    await registerMember(a.db, 'A')
    await b.repo.addTransaction({ ...input, amount: 800 })
    await a.sync()
    await b.sync()
    await a.sync()
    expect(await dump(a)).toEqual(await dump(b))
    expect((await b.db.transactions.get(id))?.createdBy).toBe('A')
    expect((await a.db.transactions.toArray()).map((t) => t.createdBy).sort()).toEqual(['A', 'B'])
    expect(await a.db.outbox.count()).toBe(0)
    expect((await a.db.meta.get('sync'))?.lastSyncAt).toBeGreaterThan(0)
  })

  it('オフライン中の編集と削除が、合流後に新しい方へ収束する', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    const x = await a.repo.addTransaction(input)
    const y = await a.repo.addTransaction(input)
    await a.sync()
    await b.sync()
    await a.repo.updateTransaction(x, { ...input, amount: 1 })
    await b.repo.updateTransaction(x, { ...input, amount: 2 })
    await b.repo.deleteTransaction(y)
    await a.repo.updateTransaction(y, { ...input, amount: 3 })
    await b.sync()
    await a.sync()
    await b.sync()
    expect(await dump(a)).toEqual(await dump(b))
    expect((await a.db.transactions.get(x))?.amount).toBe(2)
    expect(await a.db.transactions.get(y)).toMatchObject({ amount: 3, deletedAt: null })
  })

  it('updatedAt が同じで内容が違う場合は、サーバーの内容にそろう', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    const id = await a.repo.addTransaction(input)
    await a.sync()
    await b.sync()
    const t = (await a.db.transactions.get(id))!
    await a.db.transactions.put({ ...t, amount: 10, updatedAt: 9999 })
    await b.db.transactions.put({ ...t, amount: 20, updatedAt: 9999 })
    await b.sync()
    await a.sync()
    await b.sync()
    expect(await dump(a)).toEqual(await dump(b))
    expect((await a.db.transactions.get(id))?.amount).toBe(20)
  })

  it('同じ定期取引を 2 台で生成しても 1 件になり、相手のルール編集と取引の削除を上書きしない', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.repo.saveRecurringRule(rule)
    await a.sync()
    await b.sync()
    const r = (await a.db.recurringRules.toArray())[0]!
    await a.repo.saveRecurringRule({ ...r, amount: 2000 })
    await a.repo.applyRecurring('2026-12-15')
    const [tx] = await a.db.transactions.toArray()
    await a.repo.deleteTransaction(tx!.id)
    expect(await b.repo.applyRecurring('2026-12-20')).toBe(1)
    await b.sync()
    await a.sync()
    await b.sync()
    expect(await dump(a)).toEqual(await dump(b))
    const all = await b.db.transactions.toArray()
    expect(all).toHaveLength(1)
    expect(all[0]!.deletedAt).not.toBeNull()
    expect((await b.db.recurringRules.toArray())[0]).toMatchObject({ amount: 2000, lastGenerated: '2026-12' })
    expect(await b.repo.applyRecurring('2026-12-25')).toBe(0)
  })

  it('サーバーのデータが空になったら、両方の端末の全件で復元する', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.repo.addTransaction(input)
    await a.sync()
    await b.sync()
    store.db.exec('DELETE FROM records')
    store.setMeta('serverId', 'restored')
    await b.repo.addTransaction(input)
    await a.sync()
    await b.sync()
    await a.sync()
    expect(await dump(a)).toEqual(await dump(b))
    expect(await a.db.transactions.count()).toBe(2)
  })

  it('届かなかった変更は残り、次の同期で送る。送信中の編集も失わない', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.sync()
    const id = await a.repo.addTransaction(input)
    await expect(syncAll(a.db, async () => { throw new Error('timeout') })).rejects.toMatchObject({ reason: 'offline' })
    expect(await a.db.outbox.count()).toBe(1)
    let edited = false
    await syncAll(a.db, async (path, body) => {
      const res = await a.send(path, body)
      if (!edited) {
        edited = true
        await a.repo.updateTransaction(id, { ...input, amount: 900 })
      }
      return res
    })
    await b.sync()
    expect((await b.db.transactions.get(id))?.amount).toBe(900)
  })

  it('登録を取り消された端末は、データを残したまま同期を止める', async () => {
    const a = await addPhone('A')
    await a.repo.addTransaction(input)
    store.removeDevice(store.listDevices()[0]!.id)
    await expect(a.sync()).rejects.toBeInstanceOf(SyncError)
    expect((await a.db.meta.get('sync'))?.revoked).toBe(true)
    expect(await a.db.transactions.count()).toBe(1)
  })

  it('1 回の上限を超える件数も、すべて送受信する', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.db.transactions.bulkAdd(
      Array.from({ length: 2500 }, (_, i) => ({ ...input, id: `t${i}`, createdAt: 1, updatedAt: 1, deletedAt: null })),
    )
    await a.sync()
    await b.sync()
    expect(await b.db.transactions.count()).toBe(2500)
  })
})

describe('口座・予算・カードの同期', () => {
  const fill = async (a: Phone) => {
    const bank = await a.repo.saveAccount({ kind: 'bank', name: 'テスト銀行' })
    const columns = { date: 0, description: 1, out: 2, in: 3, signed: null, balance: 4 }
    await a.db.accounts.update(bank, { format: { headerKey: 'k', columns }, updatedAt: clock() })
    await a.repo.saveBalance(bank, '2027-01-01', 1000)
    const card = await a.repo.saveAccount({ kind: 'card', name: 'テストカード' })
    await a.repo.saveCard(card, { ...DEFAULT_CARD, closingDay: 15, target: { amount: 1000, from: '2027-01-01', to: '2027-12-31' } })
    await a.repo.saveBudget('2027-01', 200_000)
    await a.repo.addCardBenefit({ accountId: card, date: '2027-01-02', name: '優待', value: 500 })
    await a.repo.saveGoal({ name: '旅行', targetAmount: 1000, currentAmount: 100 })
    await a.repo.addTransaction({ ...input, accountId: card })
  }
  const all = async ({ db }: Phone) =>
    Object.fromEntries(await Promise.all(SYNC_KINDS.map(async (k) => [k, await db.table(k).toArray()])))

  it('すべての種別が 2 台で同じ内容になり、未送信が残らない', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await fill(a)
    await a.sync()
    await b.sync()
    expect(await all(b)).toEqual(await all(a))
    expect((await all(b)).budgets).toHaveLength(1)
    expect(await a.db.outbox.count()).toBe(0)
  })

  it('古いサーバーが受け付けない種別は未送信のまま残し、サーバーの更新後に送る', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await fill(a)
    const unknown: string[] = ['accounts', 'balanceSnapshots', 'transfers', 'budgets', 'cardBenefits', 'savingGoals', 'loans']
    let calls = 0
    const old: Send = async (path, body) => {
      if (++calls > 10) throw new Error('同期が終わらない')
      const req = body as SyncRequest
      const res = await a.send(path, { ...req, changes: req.changes.filter((c) => !unknown.includes(c.kind)) })
      const rejected = req.changes.filter((c) => unknown.includes(c.kind)).map((c) => ({ kind: c.kind, id: c.record.id }))
      return { ...res, body: { ...(res.body as object), rejected } }
    }
    await syncAll(a.db, old, clock)
    expect(await a.db.outbox.count()).toBe(6)
    // 受け付けられない記録が 1 回の送信件数を超えても、ほかの記録の送信を妨げない
    await a.db.transfers.bulkAdd(Array.from({ length: 1001 }, (_, i) => ({
      id: `t${i}`, date: '2027-01-01', amount: 1, fromAccountId: null, toAccountId: null, sourceAccountId: 'x', memo: '', updatedAt: 1, deletedAt: null,
    })))
    await a.repo.addTransaction({ ...input, amount: 900 })
    await syncAll(a.db, old, clock)
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind = 'transactions'").get()!.n).toBe(2)
    await a.sync()
    await b.sync()
    expect(await a.db.outbox.count()).toBe(0)
    expect(await all(b)).toEqual(await all(a))
  })
})

describe('給与明細の同期', () => {
  const slip = (payDate: string) => ({
    payDate, month: '2026-12', kind: 'salary' as const, gross: 300_000, deductions: 80_000, net: 220_000,
    items: [{ section: 'pay' as const, name: '架空手当', value: 300_000 }, { section: 'tax' as const, name: '架空保険', value: 80_000 }],
  })
  const fresh = { link: null, accountId: null }
  /** この端末が、これまでに受け取った応答のすべて */
  const spy = (p: Phone) => {
    const seen: string[] = []
    const send: Send = async (path, body) => {
      const res = await p.send(path, body)
      seen.push(JSON.stringify(res))
      return res
    }
    return { seen, sync: () => syncAll(p.db, send, clock) }
  }

  it('配偶者には収入だけが届き、内訳、項目の名前、明細の存在は届かない', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    const wife = spy(b)
    await a.repo.savePayslip(slip('2027-01-25'), fresh)
    await a.sync()
    await wife.sync()
    const [p] = await a.db.payslips.toArray()
    await a.repo.deletePayslip(p!.id, false)
    await a.sync()
    await wife.sync()
    expect((await b.db.transactions.toArray()).map((t) => t.amount)).toEqual([220_000])
    expect(await b.db.payslips.count()).toBe(0)
    const all = wife.seen.join()
    expect(all).toContain('220000')
    for (const word of ['payslips', '架空手当', '架空保険', '300000', '80000', p!.id]) expect(all).not.toContain(word)
    expect(await a.db.outbox.count()).toBe(0)
  })

  it('本人の 2 台目には届き、登録前に入れた明細にも持ち主が付く', async () => {
    const a = await addPhone('A')
    await a.db.meta.clear()
    await a.repo.savePayslip(slip('2027-01-25'), fresh)
    await registerMember(a.db, 'A')
    await a.sync()
    const a2 = await addPhone('A')
    await a2.sync()
    expect(await a2.db.payslips.toArray()).toEqual(await a.db.payslips.toArray())
    expect((await a2.db.payslips.toArray())[0]!.member).toBe('A')
  })

  it('配偶者の明細の ID を知っていても、読むことも書き換えることもできない', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.repo.savePayslip(slip('2027-01-25'), fresh)
    await a.sync()
    const mine = (await a.db.payslips.toArray())[0]!
    await b.sync()
    for (const member of ['B', 'A', undefined]) {
      const record = { ...mine, member, items: [], updatedAt: 9_999_999 }
      const res = await b.send('/api/sync', { serverId: store.getMeta('serverId'), cursor: 0, changes: [{ kind: 'payslips', record }] })
      expect(JSON.stringify(res)).not.toContain('架空手当')
      expect((res.body as { rejected: unknown[] }).rejected).toHaveLength(1)
    }
    const row = store.db.prepare("SELECT json FROM records WHERE kind = 'payslips'").get()!
    expect(JSON.parse(row.json as string)).toEqual(mine)
  })

  it('配偶者の明細だけで 1 回の上限を超えても、後の記録まで受け取れる', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await a.db.payslips.bulkAdd(Array.from({ length: 2500 }, (_, i) => ({ ...slip('2027-01-25'), id: `p${i}`, member: 'A', transactionId: null, updatedAt: 1, deletedAt: null })))
    await a.sync()
    await a.repo.addTransaction(input)
    await a.sync()
    await b.sync()
    expect([await b.db.transactions.count(), await b.db.payslips.count()]).toEqual([1, 0])
  })

  it('内訳だけの変更は、本人のほかの端末にだけ知らせる', async () => {
    const [a] = [await addPhone('A'), await addPhone('A'), await addPhone('B')]
    await a.sync()
    store.db.exec('UPDATE devices SET notify_at = NULL')
    const before = a.db.payslips
    await before.add({ ...slip('2027-01-25'), id: 'p', member: 'A', transactionId: null, updatedAt: 1, deletedAt: null })
    await a.sync()
    expect(store.listDevices().map((d) => [d.member, d.notifyAt !== null])).toEqual([['A', false], ['A', true], ['B', false]])
  })

  it('端末を別の人が登録し直すと、前の人の明細は送らず、新しい人の明細を受け取る', async () => {
    const a = await addPhone('A')
    const b = await addPhone('B')
    await b.repo.savePayslip(slip('2026-12-25'), fresh)
    await b.sync()
    await a.sync()
    await a.repo.savePayslip(slip('2027-01-25'), fresh)
    const { token } = store.addDevice('B', 'B')
    await registerMember(a.db, 'B')
    await syncAll(a.db, async (_p, body) => ({ status: 200, body: JSON.parse(JSON.stringify(store.sync(store.findDeviceByToken(token)!, body as SyncRequest))) }), clock)
    expect((await a.repo.ownPayslips()).map((p) => p.payDate)).toEqual(['2026-12-25'])
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind = 'payslips'").get()!.n).toBe(1)
    expect(await a.db.outbox.count()).toBe(0)
  })
})
