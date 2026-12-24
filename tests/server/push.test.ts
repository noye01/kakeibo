import { createPublicKey, verify } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPushSender, isPushEndpoint, loadVapidKeys, MAX_RETRIES, MIN_INTERVAL_MS, RETRY_INTERVAL_MS, sendDueNotifications } from '../../server/push'
import { Store } from '../../server/store'

let now = 10_000_000_000
const clock = () => now
let store: Store
const endpoint = 'https://web.push.apple.com/abc'

beforeEach(() => {
  now = 10_000_000_000
  store = new Store(':memory:', clock)
})
afterEach(() => store.close())

it('既知のプッシュ配信サーバーだけを許可する', () => {
  expect(isPushEndpoint(endpoint)).toBe(true)
  expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true)
  for (const bad of ['http://web.push.apple.com/a', 'https://192.168.1.1/', 'https://push.apple.com.evil.com/', 'https://web.push.apple.com:8080/', null])
    expect(isPushEndpoint(bad)).toBe(false)
})

it('本文なしで送り、VAPID 署名を公開鍵で検証できる', async () => {
  const keys = loadVapidKeys(store)
  expect(loadVapidKeys(store)).toEqual(keys)
  const fetchFn = vi.fn(async () => new Response(null, { status: 201 }))
  const send = createPushSender(keys, 'https://x.duckdns.org', fetchFn as typeof fetch, clock)
  expect(await send(endpoint)).toBe('sent')
  const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1]
  expect(init.body).toBeUndefined()
  const jwt = /t=([^,]+), k=(.+)$/.exec((init.headers as Record<string, string>).Authorization!)!
  const [h, p, s] = jwt[1]!.split('.') as [string, string, string]
  expect(JSON.parse(Buffer.from(p, 'base64url').toString()).aud).toBe('https://web.push.apple.com')
  const point = Buffer.from(jwt[2]!, 'base64url')
  const key = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
    format: 'jwk',
  })
  expect(verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true)
})

it('起動時に知らせ、同期されなければ 1 時間おきに 4 回まで送り直す', async () => {
  const { device } = store.addDevice('A', 'x')
  store.setPushEndpoint(device.id, endpoint)
  store.scheduleNotifyAll()
  const send = vi.fn(async () => 'sent' as const)
  for (let i = 0; i < 10; i++) {
    await sendDueNotifications(store, send, clock)
    await sendDueNotifications(store, send, clock)
    now += RETRY_INTERVAL_MS
  }
  expect(send).toHaveBeenCalledTimes(1 + MAX_RETRIES)
})

it('再起動が続いても、最短間隔を空けて必ず 1 回は送る', async () => {
  const { device } = store.addDevice('A', 'x')
  store.setPushEndpoint(device.id, endpoint)
  const send = vi.fn(async () => 'sent' as const)
  store.scheduleNotifyAll()
  await sendDueNotifications(store, send, clock)
  now += 60_000
  store.scheduleNotifyAll()
  await sendDueNotifications(store, send, clock)
  expect(send).toHaveBeenCalledTimes(1)
  now += MIN_INTERVAL_MS
  await sendDueNotifications(store, send, clock)
  expect(send).toHaveBeenCalledTimes(2)
})

it('失敗したら後で再試行し、購読が失効していれば宛先を消す', async () => {
  const { device } = store.addDevice('A', 'x')
  store.setPushEndpoint(device.id, endpoint)
  store.scheduleNotifyAll()
  await sendDueNotifications(store, async () => 'failed', clock)
  expect(store.listDevices()[0]).toMatchObject({ notifyAttempts: 0, lastPushAt: null, pushEndpoint: endpoint })
  now += 60_000
  await sendDueNotifications(store, async () => 'gone', clock)
  expect(store.listDevices()[0]!.pushEndpoint).toBeNull()
})
