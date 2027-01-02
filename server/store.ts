import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { isPrivateKind, mergeRecord, type SyncChange, type SyncKind, type SyncRequest, type SyncResponse } from '../src/domain/sync'
import type { Payslip } from '../src/domain/types'
import { isSyncChange } from './kinds'

export interface Device {
  id: string
  /** 利用者名 */
  member: string
  /** 端末の表示名 */
  label: string
  cursor: number
  pushEndpoint: string | null
  /** 同期通知の送信予定時刻。予定なしは null */
  notifyAt: number | null
  notifyAttempts: number
  lastPushAt: number | null
  lastSyncAt: number | null
  createdAt: number
}

/** 相手の変更を知らせるまでの待ち時間。連続入力を 1 回の通知にまとめる */
export const CHANGE_SETTLE_MS = 60_000
const PAGE_SIZE = 2000

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

type Row = Record<string, unknown>
const toDevice = (r: Row): Device => ({
  id: r.id as string,
  member: r.member as string,
  label: r.label as string,
  cursor: r.cursor as number,
  pushEndpoint: r.push_endpoint as string | null,
  notifyAt: r.notify_at as number | null,
  notifyAttempts: r.notify_attempts as number,
  lastPushAt: r.last_push_at as number | null,
  lastSyncAt: r.last_sync_at as number | null,
  createdAt: r.created_at as number,
})

export class Store {
  readonly db: DatabaseSync
  private readonly clock: () => number

  constructor(path: string, clock: () => number = Date.now) {
    this.clock = clock
    this.db = new DatabaseSync(path)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS records (
        kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL UNIQUE, json TEXT NOT NULL,
        PRIMARY KEY (kind, id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, member TEXT NOT NULL, label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        cursor INTEGER NOT NULL DEFAULT 0, push_endpoint TEXT, notify_at INTEGER,
        notify_attempts INTEGER NOT NULL DEFAULT 0, last_push_at INTEGER, last_sync_at INTEGER,
        created_at INTEGER NOT NULL
      ) STRICT;
    `)
    if (!this.getMeta('serverId')) this.setMeta('serverId', randomUUID())
  }

  close() {
    this.db.close()
  }

  getMeta(key: string): string | null {
    return ((this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined)?.value as string) ?? null
  }

  setMeta(key: string, value: string) {
    this.db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  // ---- 端末 ----

  addDevice(member: string, label: string): { device: Device; token: string } {
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO devices (id, member, label, token_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, member, label, hashToken(token), this.clock())
    return { device: this.getDevice(id)!, token }
  }

  private getDevice(id: string): Device | null {
    const r = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Row | undefined
    return r ? toDevice(r) : null
  }

  findDeviceByToken(token: string): Device | null {
    const r = this.db.prepare('SELECT * FROM devices WHERE token_hash = ?').get(hashToken(token)) as Row | undefined
    return r ? toDevice(r) : null
  }

  listDevices(): Device[] {
    return (this.db.prepare('SELECT * FROM devices ORDER BY created_at').all() as Row[]).map(toDevice)
  }

  removeDevice(id: string) {
    this.db.prepare('DELETE FROM devices WHERE id = ?').run(id)
  }

  setPushEndpoint(id: string, endpoint: string | null) {
    this.transaction(() => {
      // 再登録した端末の古い登録が残っていても、通知が二重に届かないようにする
      if (endpoint) this.db.prepare('UPDATE devices SET push_endpoint = NULL WHERE push_endpoint = ?').run(endpoint)
      this.db.prepare('UPDATE devices SET push_endpoint = ? WHERE id = ?').run(endpoint, id)
    })
  }

  // ---- 同期通知の予定 ----

  /** PC の起動・復帰時に、全端末への通知を予定する */
  scheduleNotifyAll() {
    this.db.prepare('UPDATE devices SET notify_at = ?, notify_attempts = 0').run(this.clock())
  }

  dueNotifications(minIntervalMs: number): Device[] {
    const now = this.clock()
    return (
      this.db
        .prepare(
          `SELECT * FROM devices WHERE push_endpoint IS NOT NULL AND notify_at <= ?
             AND (last_push_at IS NULL OR last_push_at <= ?)`,
        )
        .all(now, now - minIntervalMs) as Row[]
    ).map(toDevice)
  }

  recordPush(id: string, nextNotifyAt: number | null) {
    this.db
      .prepare('UPDATE devices SET last_push_at = ?, notify_attempts = notify_attempts + 1, notify_at = ? WHERE id = ?')
      .run(this.clock(), nextNotifyAt, id)
  }

  postponeNotification(id: string, at: number) {
    this.db.prepare('UPDATE devices SET notify_at = ? WHERE id = ?').run(at, id)
  }

  // ---- 同期 ----

  private maxSeq(): number {
    return (this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM records').get() as Row).s as number
  }

  sync(device: Device, req: SyncRequest): SyncResponse {
    return this.transaction(() => {
      const serverId = this.getMeta('serverId')!
      const get = this.db.prepare('SELECT json FROM records WHERE kind = ? AND id = ?')
      const put = this.db.prepare(
        `INSERT INTO records (kind, id, seq, json) VALUES (?, ?, ?, ?)
         ON CONFLICT(kind, id) DO UPDATE SET seq = excluded.seq, json = excluded.json`,
      )
      let seq = this.maxSeq()
      // バックアップから戻した場合、端末のカーソルがサーバーの連番を追い越していることがある
      const reset = (req.serverId !== null && req.serverId !== serverId) || req.cursor > seq
      const since = reset || req.serverId === null ? 0 : req.cursor

      const rejected: SyncResponse['rejected'] = []
      /** 端末の変更が採用されず、サーバー側の内容を返す必要があるもの */
      const authoritative = new Map<string, SyncChange>()
      let accepted = false
      /** 本人のほかの端末にだけ知らせる変更 */
      let acceptedPrivate = false
      for (const c of req.changes as unknown[]) {
        if (!isSyncChange(c)) {
          const x = c as { kind?: unknown; record?: { id?: unknown } } | null
          rejected.push({ kind: String(x?.kind), id: String(x?.record?.id) })
          continue
        }
        const row = get.get(c.kind, c.record.id) as Row | undefined
        const current = row ? (JSON.parse(row.json as string) as typeof c.record) : undefined
        // ほかの人の記録は、書き込みも、内容を返すこともしない
        if (isPrivateKind(c.kind) && [c.record, current ?? c.record].some((r) => (r as Payslip).member !== device.member)) {
          rejected.push({ kind: c.kind, id: c.record.id })
          continue
        }
        const merged = mergeRecord(c.kind, current, c.record)
        if (merged !== current) {
          put.run(c.kind, c.record.id, ++seq, JSON.stringify(merged))
          if (isPrivateKind(c.kind)) acceptedPrivate = true
          else accepted = true
        }
        if (merged !== c.record) authoritative.set(`${c.kind}/${c.record.id}`, { kind: c.kind, record: merged } as SyncChange)
      }

      const rows = this.db
        .prepare('SELECT kind, id, seq, json FROM records WHERE seq > ? ORDER BY seq LIMIT ?')
        .all(since, PAGE_SIZE + 1) as Array<{ kind: SyncKind; id: string; seq: number; json: string }>
      const more = rows.length > PAGE_SIZE
      const page = rows.slice(0, PAGE_SIZE)
      // カーソルは、返さなかった記録の分も進める
      const cursor = page.at(-1)?.seq ?? since
      const visible = page
        .map((r) => ({ kind: r.kind, record: JSON.parse(r.json) }) as SyncChange)
        .filter((c) => !isPrivateKind(c.kind) || (c.record as Payslip).member === device.member)
      for (const c of visible) authoritative.delete(`${c.kind}/${c.record.id}`)

      const now = this.clock()
      this.db.prepare('UPDATE devices SET cursor = ? WHERE id = ?').run(cursor, device.id)
      if (!more && !reset)
        this.db
          .prepare('UPDATE devices SET last_sync_at = ?, notify_at = NULL, notify_attempts = 0 WHERE id = ?')
          .run(now, device.id)
      if (accepted)
        this.db
          .prepare('UPDATE devices SET notify_at = ?, notify_attempts = 0 WHERE id <> ? AND notify_at IS NULL')
          .run(now + CHANGE_SETTLE_MS, device.id)
      else if (acceptedPrivate)
        this.db
          .prepare('UPDATE devices SET notify_at = ?, notify_attempts = 0 WHERE id <> ? AND member = ? AND notify_at IS NULL')
          .run(now + CHANGE_SETTLE_MS, device.id, device.member)

      return {
        serverId,
        reset,
        cursor,
        changes: [...visible, ...authoritative.values()],
        more,
        rejected,
        member: device.member,
      }
    })
  }
}
