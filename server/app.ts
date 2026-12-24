import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SyncRequest } from '../src/domain/sync'
import { isPairingCode, type Pairing } from './pairing'
import { isPushEndpoint } from './push'
import type { Asset } from './static'
import type { Device, Store } from './store'

const MAX_BODY = 20 * 1024 * 1024
/** Chrome の Cookie 有効期限の上限。同期のたびに延長する */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60
const COOKIE = '__Host-kakeibo'

export interface AppOptions {
  store: Store
  pairing: Pairing
  assets: Map<string, Asset>
  vapidPublicKey: string
  /** 例: https://name.duckdns.org:8443 */
  origin: string
  /** 自オリジン以外で API の利用を許すオリジン (Android アプリ)。Cookie は受け付けず Bearer トークンだけを使う */
  appOrigins?: string[]
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'JSON で送信してください')
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length
    if (size > MAX_BODY) throw new HttpError(413, '送信サイズが大きすぎます')
    chunks.push(c)
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {
    // 下の例外にまとめる
  }
  throw new HttpError(400, 'JSON の形式が不正です')
}

const cookieToken = (req: IncomingMessage) =>
  req.headers.cookie
    ?.split(';')
    .map((c) => c.trim().split('='))
    .find(([k]) => k === COOKIE)?.[1]

const tokenCookie = (token: string) =>
  `${COOKIE}=${token}; Path=/; Max-Age=${COOKIE_MAX_AGE}; Secure; HttpOnly; SameSite=Strict`

const parseSync = (b: Record<string, unknown>): SyncRequest => {
  const { serverId, cursor, changes } = b
  if (
    !(serverId === null || typeof serverId === 'string') ||
    !Number.isSafeInteger(cursor) || (cursor as number) < 0 ||
    !Array.isArray(changes)
  )
    throw new HttpError(400, '同期要求の形式が不正です')
  return { serverId, cursor: cursor as number, changes }
}

export const createApp = (o: AppOptions) => {
  const host = new URL(o.origin).host
  const appOrigins = new Set(o.appOrigins)

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  const authenticate = (req: IncomingMessage, res: ServerResponse): Device => {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const token = bearer ?? cookieToken(req)
    const device = token ? o.store.findDeviceByToken(token) : null
    if (!token || !device) throw new HttpError(401, '端末が登録されていません')
    if (!bearer) res.setHeader('Set-Cookie', tokenCookie(token))
    return device
  }

  const api = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const origin = req.headers.origin
    if (origin !== undefined && origin !== o.origin) {
      if (!appOrigins.has(origin)) throw new HttpError(403, '許可されていないオリジンです')
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        })
        res.end()
        return
      }
    }
    switch (`${req.method} ${path}`) {
      case 'GET /api/health':
        return json(res, 200, { ok: true })
      case 'POST /api/pair': {
        const { code, label, native } = await readJson(req)
        if (!isPairingCode(code)) throw new HttpError(400, '登録コードの形式が不正です')
        const r = o.pairing.redeem(code)
        if (r === 'limited') throw new HttpError(429, '失敗が続いたため、しばらく登録できません')
        if (r === 'invalid') throw new HttpError(410, '登録コードが無効か、期限切れです')
        const name = typeof label === 'string' && label.trim() ? label.trim().slice(0, 40) : '端末'
        const { token } = o.store.addDevice(r.member, name)
        // ブラウザにはスクリプトから読めない Cookie だけを渡す
        if (native === true) return json(res, 200, { member: r.member, token })
        res.setHeader('Set-Cookie', tokenCookie(token))
        return json(res, 200, { member: r.member })
      }
      case 'POST /api/sync': {
        const device = authenticate(req, res)
        return json(res, 200, o.store.sync(device, parseSync(await readJson(req))))
      }
      case 'GET /api/push/key':
        authenticate(req, res)
        return json(res, 200, { publicKey: o.vapidPublicKey })
      case 'POST /api/push/subscription': {
        const device = authenticate(req, res)
        const { endpoint } = await readJson(req)
        if (endpoint !== null && !isPushEndpoint(endpoint)) throw new HttpError(400, '通知の宛先が不正です')
        o.store.setPushEndpoint(device.id, endpoint)
        return json(res, 200, { ok: true })
      }
      default:
        throw new HttpError(404, '見つかりません')
    }
  }

  const page = (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '許可されていないメソッドです')
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    const asset = o.assets.get(path)
    if (!asset) throw new HttpError(404, '見つかりません')
    let body = asset.body
    // ホーム画面から最初に開いたときに登録できるよう、start_url へ登録コードを引き継ぐ
    const code = url.searchParams.get('pair')
    if (isPairingCode(code)) {
      if (path === '/index.html')
        body = Buffer.from(body.toString('utf8').replace('/manifest.webmanifest"', `/manifest.webmanifest?pair=${code}"`))
      else if (path === '/manifest.webmanifest')
        body = Buffer.from(JSON.stringify({ ...JSON.parse(body.toString('utf8')), id: '/', start_url: `/?pair=${code}` }))
    }
    res.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Length': body.length,
      'Cache-Control': asset.immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      // DNS リバインディングで別の名前から到達した要求を拒否する
      if (req.headers.host !== host) throw new HttpError(421, 'ホスト名が一致しません')
      const url = new URL(req.url ?? '/', o.origin)
      if (url.pathname.startsWith('/api/')) await api(req, res, url.pathname)
      else page(req, res, url)
    } catch (e) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (!(e instanceof HttpError)) console.error('要求の処理に失敗:', e)
      json(res, e instanceof HttpError ? e.status : 500, { error: e instanceof HttpError ? e.message : '内部エラー' })
    }
  }
}
