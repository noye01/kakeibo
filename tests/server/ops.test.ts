import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { backupDaily, restoreBackup } from '../../server/backup'
import { isUsable, needsRenewal } from '../../server/certificate'
import { DuckDns, isPrivateIPv4 } from '../../server/duckdns'
import { Store } from '../../server/store'

/** home.duckdns.org 用の自己署名証明書 (有効期間 90 日、秘密鍵は破棄済み) */
const pem = `-----BEGIN CERTIFICATE-----
MIIBpzCCAU6gAwIBAgIUPTzjjcsqxG6+Hacsa7xhUDQYPVQwCgYIKoZIzj0EAwIw
GzEZMBcGA1UEAwwQaG9tZS5kdWNrZG5zLm9yZzAeFw0yNjEyMjQxNzAzMzdaFw0y
NzAzMjQxNzAzMzdaMBsxGTAXBgNVBAMMEGhvbWUuZHVja2Rucy5vcmcwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAAR6/AkRx1khHg4yPpqtt5GURMMEnahbLw5wNcKs
8WNhG9ZULFenE/1zMW/0iJ//sf2LjNVTiIBpfNRFXb8777GKo3AwbjAdBgNVHQ4E
FgQUOQZ25/ixvfNycivERra4avDh8p8wHwYDVR0jBBgwFoAUOQZ25/ixvfNycivE
Rra4avDh8p8wDwYDVR0TAQH/BAUwAwEB/zAbBgNVHREEFDASghBob21lLmR1Y2tk
bnMub3JnMAoGCCqGSM49BAMCA0cAMEQCIDsD48DqfIvu1S0/ysmmHhN2YbGigA0i
2efWtrR14kwZAiALv+UuY+zQI8mTak6NeUnstXcrMHFsxI21R+wD2MxDAA==
-----END CERTIFICATE-----`

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kakeibo-')) })
afterEach(() => rmSync(dir, { recursive: true }))

it('1 日 1 回バックアップし、30 世代を残す', () => {
  const store = new Store(join(dir, 'db.sqlite'))
  const days = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`)
  for (const d of days) expect(backupDaily(store, join(dir, 'b'), d)).toBe(true)
  expect(backupDaily(store, join(dir, 'b'), days.at(-1)!)).toBe(false)
  expect(readdirSync(join(dir, 'b')).sort()[0]).toBe('kakeibo-2026-12-02.sqlite')
  store.close()
})

it('復元すると内容が戻り、端末に再送を求める', () => {
  const path = join(dir, 'db.sqlite')
  const store = new Store(path)
  const { device } = store.addDevice('A', 'x')
  const record = { id: 'c', name: '食費', type: 'expense' as const, sortOrder: 0, hidden: false, updatedAt: 1, deletedAt: null }
  const before = store.sync(device, { serverId: null, cursor: 0, changes: [{ kind: 'categories', record }] })
  backupDaily(store, join(dir, 'b'), '2026-12-25')
  store.close()
  restoreBackup(join(dir, 'b', 'kakeibo-2026-12-25.sqlite'), path)
  const restored = new Store(path)
  const res = restored.sync(device, { serverId: before.serverId, cursor: before.cursor, changes: [] })
  expect(res.reset).toBe(true)
  expect(res.changes).toHaveLength(1)
  restored.close()
})

it('証明書は期限の 1/3 前に更新し、名前が違えば使わない', () => {
  const { validFrom, validTo } = new X509Certificate(pem)
  const [from, to] = [Date.parse(validFrom), Date.parse(validTo)]
  const at = (r: number) => from + (to - from) * r
  expect(needsRenewal(pem, 'home.duckdns.org', at(0.5))).toBe(false)
  expect(needsRenewal(pem, 'home.duckdns.org', at(0.7))).toBe(true)
  expect(isUsable(pem, 'home.duckdns.org', at(0.7))).toBe(true)
  expect(isUsable(pem, 'other.duckdns.org', at(0.5))).toBe(false)
  expect(isUsable(pem, 'home.duckdns.org', at(1.1))).toBe(false)
})

it('DuckDNS の失敗時に、トークンをエラーに含めない', async () => {
  const token = 'secret-token'
  const ko = new DuckDns('home', token, vi.fn(async () => new Response('KO')) as typeof fetch)
  await expect(ko.setAddress('192.168.1.2')).rejects.toThrow('拒否')
  const down = new DuckDns('home', token, (async (u: string) => { throw new Error(u) }) as unknown as typeof fetch)
  const e = await down.setAddress('192.168.1.2').catch((x: Error) => x)
  expect(JSON.stringify([String(e), (e as Error).cause ?? ''])).not.toContain(token)
})

it('プライベートアドレスを判定する', () => {
  expect(['10.0.0.1', '172.16.0.1', '172.31.9.9', '192.168.1.10'].every(isPrivateIPv4)).toBe(true)
  expect(['172.32.0.1', '100.64.0.1', '8.8.8.8', '169.254.1.1'].some(isPrivateIPv4)).toBe(false)
})
