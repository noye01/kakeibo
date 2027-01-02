import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import type { Store } from './store'

/** 同じ端末への通知の最短間隔 */
export const MIN_INTERVAL_MS = 30 * 60_000
/** 同期されなかった端末へ送り直す間隔と、最初の 1 回を除く回数 */
export const RETRY_INTERVAL_MS = 60 * 60_000
export const MAX_RETRIES = 4
const NETWORK_RETRY_MS = 60_000
/** 端末が圏外のときにプッシュ配信サーバーが保持する秒数 */
const TTL_SECONDS = 4 * 60 * 60

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/]

/** 任意の URL へリクエストさせられないよう、既知のプッシュ配信サーバーに限定する */
export const isPushEndpoint = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length > 2000) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && u.port === '' && !u.username && PUSH_HOSTS.some((h) => h.test(u.hostname))
  } catch {
    return false
  }
}

export interface VapidKeys {
  /** 端末の PushManager.subscribe に渡す公開鍵 (非圧縮点、base64url) */
  publicKey: string
  privateKeyPem: string
}

export const loadVapidKeys = (store: Store): VapidKeys => {
  const saved = store.getMeta('vapid')
  if (saved) return JSON.parse(saved) as VapidKeys
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')])
  const keys: VapidKeys = {
    publicKey: point.toString('base64url'),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  store.setMeta('vapid', JSON.stringify(keys))
  return keys
}

const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')

export const vapidAuthorization = (keys: VapidKeys, endpoint: string, subject: string, now: number): string => {
  const body = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: subject,
  })}`
  const signature = sign('sha256', Buffer.from(body), {
    key: createPrivateKey(keys.privateKeyPem),
    dsaEncoding: 'ieee-p1363',
  })
  return `vapid t=${body}.${signature.toString('base64url')}, k=${keys.publicKey}`
}

export type PushResult = 'sent' | 'gone' | 'failed'

/** 本文が空の通知を送る。家計データは含めない */
export const createPushSender =
  (keys: VapidKeys, subject: string, fetchFn: typeof fetch = fetch, clock: () => number = Date.now) =>
  async (endpoint: string): Promise<PushResult> => {
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidAuthorization(keys, endpoint, subject, clock()),
          TTL: String(TTL_SECONDS),
          Urgency: 'high',
          Topic: 'kakeibo-sync',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (res.ok) return 'sent'
      return res.status === 404 || res.status === 410 ? 'gone' : 'failed'
    } catch {
      return 'failed'
    }
  }

/** 予定時刻を過ぎた通知を送る。定期的に呼ぶ */
export const sendDueNotifications = async (
  store: Store,
  send: (endpoint: string) => Promise<PushResult>,
  clock: () => number = Date.now,
): Promise<void> => {
  for (const d of store.dueNotifications(MIN_INTERVAL_MS)) {
    const result = await send(d.pushEndpoint!)
    if (result === 'sent') store.recordPush(d.id, d.notifyAttempts < MAX_RETRIES ? clock() + RETRY_INTERVAL_MS : null)
    else if (result === 'gone') store.setPushEndpoint(d.id, null)
    else store.postponeNotification(d.id, clock() + NETWORK_RETRY_MS)
  }
}
