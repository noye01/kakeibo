import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SyncChange, SyncRequest } from '../../src/domain/sync'
import type { RecurringRule, Transaction } from '../../src/domain/types'
import { CHANGE_SETTLE_MS, Store, type Device } from '../../server/store'

let now = 1_000_000
let store: Store
let a: Device
let b: Device

beforeEach(() => {
  now = 1_000_000
  store = new Store(':memory:', () => now)
  a = store.addDevice('A', 'Android').device
  b = store.addDevice('B', 'iPhone').device
})
afterEach(() => store.close())

const tx = (id: string, updatedAt: number, amount = 100): SyncChange => ({
  kind: 'transactions',
  record: { id, date: '2026-12-25', type: 'expense', amount, categoryId: 'cat-food', memo: '', createdAt: 1, updatedAt, deletedAt: null },
})
const rule = (updatedAt: number, amount: number, lastGenerated: string | null): SyncChange => ({
  kind: 'recurringRules',
  record: { id: 'r', dayOfMonth: 1, type: 'expense', amount, categoryId: 'cat-food', memo: '', active: true, lastGenerated, updatedAt, deletedAt: null },
})
const req = (cursor = 0, changes: SyncChange[] = [], serverId: string | null = store.getMeta('serverId')): SyncRequest => ({ serverId, cursor, changes })
const device = (id: string) => store.listDevices().find((d) => d.id === id)!

describe('同期', () => {
  it('送った変更が相手に届き、2 回目は差分だけになる', () => {
    store.sync(a, req(0, [tx('1', 10)], null))
    const first = store.sync(b, req(0, [], null))
    expect(first.changes.map((c) => c.record.id)).toEqual(['1'])
    expect(store.sync(b, req(first.cursor)).changes).toEqual([])
    expect(first.member).toBe('B')
  })

  it('オフライン端末が遅れて送った古い時刻の変更も、相手に届く', () => {
    store.sync(a, req(0, [tx('new', 1000)]))
    const { cursor } = store.sync(b, req())
    store.sync(a, req(0, [tx('old', 5)]))
    expect(store.sync(b, req(cursor)).changes.map((c) => c.record.id)).toEqual(['old'])
  })

  it('新しい変更を採用し、負けた端末には採用した内容を返す', () => {
    const { cursor } = store.sync(a, req(0, [tx('1', 20, 200)]))
    const res = store.sync(b, req(cursor, [tx('1', 10, 999)]))
    expect(res.changes).toEqual([tx('1', 20, 200)])
    expect(store.sync(a, req()).changes).toEqual([tx('1', 20, 200)])
  })

  it('定期ルールの編集は、相手の自動生成で上書きされない', () => {
    store.sync(a, req(0, [rule(10, 1000, null)]))
    store.sync(a, req(0, [rule(20, 2000, null)]))
    store.sync(b, req(0, [rule(10, 1000, '2026-12')]))
    const r = store.sync(a, req()).changes[0]!.record as RecurringRule
    expect([r.amount, r.lastGenerated]).toEqual([2000, '2026-12'])
  })

  it('不正なレコードだけを除き、残りは保存する', () => {
    const bad = { kind: 'transactions', record: { ...(tx('x', 1).record as Transaction), amount: -1 } } as SyncChange
    const unknown = { kind: 'constructor', record: { id: 'y' } } as unknown as SyncChange
    const res = store.sync(a, req(0, [bad, unknown, tx('ok', 1)]))
    expect(res.rejected).toEqual([{ kind: 'transactions', id: 'x' }, { kind: 'constructor', id: 'y' }])
    expect(res.changes.map((c) => c.record.id)).toEqual(['ok'])
  })

  it('件数が多いときは分割し、欠けも重複もなく受け取れる', () => {
    store.sync(a, req(0, Array.from({ length: 4500 }, (_, i) => tx(`t${i}`, 1))))
    const ids: string[] = []
    let cursor = 0
    for (let more = true; more; ) {
      const r = store.sync(b, req(cursor))
      ids.push(...r.changes.map((c) => c.record.id))
      ;({ cursor, more } = r)
    }
    expect(ids).toHaveLength(4500)
    expect(new Set(ids).size).toBe(4500)
  })

  it('データベースが入れ替わったら、再送を求めて全件を返す', () => {
    store.sync(a, req(0, [tx('1', 1)]))
    expect(store.sync(b, req(1, [], 'other')).reset).toBe(true)
    expect(store.sync(b, req(99)).reset).toBe(true)
    expect(store.sync(b, req(99)).changes).toHaveLength(1)
    expect(store.sync(b, req(1)).reset).toBe(false)
  })
})

describe('通知の予定', () => {
  it('相手の変更だけを、入力が落ち着いてから知らせる', () => {
    store.sync(a, req(0, [tx('1', 1)]))
    expect(device(a.id).notifyAt).toBeNull()
    expect(device(b.id).notifyAt).toBe(now + CHANGE_SETTLE_MS)
    store.sync(b, req())
    expect(device(b.id).notifyAt).toBeNull()
  })

  it('登録を取り消した端末のトークンは使えない', () => {
    const { device: d, token } = store.addDevice('C', 'x')
    expect(store.findDeviceByToken(token)?.id).toBe(d.id)
    store.removeDevice(d.id)
    expect(store.findDeviceByToken(token)).toBeNull()
  })
})
