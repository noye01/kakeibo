import type { KakeiboDB, SyncState } from '../db/db'
import { isRecurringId } from '../domain/recurring'
import {
  isPrivateKind,
  mergeRecord,
  SYNC_KINDS,
  type SyncChange,
  type SyncKind,
  type SyncRecords,
  type SyncRequest,
  type SyncResponse,
} from '../domain/sync'
import type { Payslip } from '../domain/types'

/** 家計簿サーバーへ JSON を送る。到達できない場合は例外を投げる */
export type Send = (path: string, body: unknown) => Promise<{ status: number; body: unknown }>

/** offline: サーバーに届かない / revoked: 端末の登録がない / failed: サーバーが処理できない */
export type SyncFailure = 'offline' | 'revoked' | 'failed'

export class SyncError extends Error {
  readonly reason: SyncFailure
  constructor(reason: SyncFailure, options?: ErrorOptions) {
    super(`同期に失敗しました (${reason})`, options)
    this.reason = reason
  }
}

const BATCH = 1000
type AnyRecord = SyncRecords[SyncKind]

/** 入れ子の値 (口座の CSV 形式、カードの設定など) も内容で比べる。undefined の項目は、ないものとして扱う */
const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameValue(x[k], y[k]))
}
const same = (a: AnyRecord | undefined, b: AnyRecord): boolean => sameValue(a, b)

const tablesOf = (db: KakeiboDB) => [...SYNC_KINDS.map((k) => db.table(k)), db.outbox, db.meta]

/** サーバーに記録がない端末は、全件を送信対象にする */
const enqueueAll = async (db: KakeiboDB, member: string) => {
  // 登録前に入力した取引にも入力者を付ける
  await db.transactions
    .filter((t) => t.createdBy === undefined && !isRecurringId(t.id))
    .modify({ createdBy: member })
  await db.payslips.filter((p) => p.member === undefined).modify({ member })
  for (const kind of SYNC_KINDS)
    await db.outbox.bulkPut((await db.table(kind).toCollection().primaryKeys()).map((id) => ({ kind, id: id as string })))
}

const keyOf = (kind: string, id: string) => `${kind}/${id}`

const readBatch = async (db: KakeiboDB, member: string, rejected: ReadonlySet<string>): Promise<SyncChange[]> => {
  const entries = await db.outbox.filter((e) => !rejected.has(keyOf(e.kind, e.id))).limit(BATCH).toArray()
  const records = await Promise.all(entries.map((e) => db.table<AnyRecord>(e.kind).get(e.id)))
  // 利用者名を変えて登録し直した端末に残る、前の人の給与明細は送らない
  const foreign = (i: number) => isPrivateKind(entries[i].kind) && (records[i] as Payslip).member !== member
  const send = entries.map((_, i) => records[i] !== undefined && !foreign(i))
  // 送らない項目を残すと、送信がいつまでも終わらない
  await db.outbox.bulkDelete(entries.filter((_, i) => !send[i]).map((e) => [e.kind, e.id]))
  return entries.flatMap((e, i) => (send[i] ? [{ kind: e.kind, record: records[i] } as SyncChange] : []))
}

/** 送信後に編集されていないものだけを、送信済みにする。サーバーが受け付けなかったものは未送信のまま残す */
const markSent = async (db: KakeiboDB, sent: readonly SyncChange[], rejected: ReadonlySet<string>) => {
  for (const c of sent)
    if (!rejected.has(keyOf(c.kind, c.record.id)) && same(await db.table<AnyRecord>(c.kind).get(c.record.id), c.record)) await db.outbox.delete([c.kind, c.record.id])
}

const applyChanges = async (db: KakeiboDB, changes: readonly SyncChange[]) => {
  for (const { kind, record } of changes) {
    const table = db.table<AnyRecord>(kind)
    const local = await table.get(record.id)
    // updatedAt が同じ場合はサーバー側を採用し、全端末を同じ内容にそろえる
    const merged = local ? mergeRecord<AnyRecord>(kind, record, local) : record
    if (!same(local, merged)) await table.put(merged)
    if (same(record, merged)) await db.outbox.delete([kind, record.id])
    else await db.outbox.put({ kind, id: record.id })
  }
}

/** 端末を登録した直後に呼ぶ。同じサーバーへの再登録では、続きから同期する */
export const registerMember = async (db: KakeiboDB, member: string): Promise<void> => {
  await db.transaction('rw', db.meta, async () => {
    const prev = await db.meta.get('sync')
    const base: SyncState = prev ?? { key: 'sync', serverId: null, cursor: 0, member, lastSyncAt: null, revoked: false }
    // 別の人の端末になったら、その人だけに届く記録を最初から受け取る
    await db.meta.put({ ...base, member, revoked: false, ...(base.member !== member && { cursor: 0 }) })
  })
}

/** 未送信の変更をすべて送り、未受信の変更をすべて受け取る。端末が未登録なら何もしない */
export const syncAll = async (db: KakeiboDB, send: Send, clock: () => number = Date.now): Promise<void> => {
  /** 今回の同期でサーバーが受け付けなかったもの。同じ同期の中では送り直さない */
  const rejected = new Set<string>()
  for (;;) {
    const state = await db.meta.get('sync')
    if (!state) return
    if (state.serverId === null) await db.transaction('rw', tablesOf(db), () => enqueueAll(db, state.member))

    const changes = await db.transaction('rw', tablesOf(db), () => readBatch(db, state.member, rejected))
    const request: SyncRequest = { serverId: state.serverId, cursor: state.cursor, changes }
    let res: Awaited<ReturnType<Send>>
    try {
      res = await send('/api/sync', request)
    } catch (e) {
      throw new SyncError('offline', { cause: e })
    }
    if (res.status === 401) {
      await db.meta.update('sync', { revoked: true })
      throw new SyncError('revoked')
    }
    if (res.status !== 200) throw new SyncError('failed')
    const r = res.body as SyncResponse
    // サーバーが端末より古いと、新しい種別の記録を受け付けない。サーバーの更新後に送れるよう残しておく
    for (const x of r.rejected) rejected.add(keyOf(x.kind, x.id))
    if (r.rejected.length > 0) console.error('サーバーが受け付けなかった記録:', r.rejected)

    const done = await db.transaction('rw', tablesOf(db), async () => {
      await markSent(db, changes, rejected)
      await applyChanges(db, r.changes)
      if (r.reset) await enqueueAll(db, r.member)
      const unsent = await db.outbox.toArray()
      // 受け付けられなかったものだけが残ったら、今回の同期は終える
      const finished = !r.more && unsent.every((e) => rejected.has(keyOf(e.kind, e.id)))
      await db.meta.update('sync', {
        serverId: r.serverId,
        cursor: r.cursor,
        member: r.member,
        revoked: false,
        ...(finished && { lastSyncAt: clock() }),
      })
      return finished
    })
    if (done) return
  }
}
