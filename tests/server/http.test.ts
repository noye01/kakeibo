import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAdmin } from '../../server/admin'
import { createApp } from '../../server/app'
import { Pairing } from '../../server/pairing'
import { Store } from '../../server/store'

const ORIGIN = 'https://home.duckdns.org:8443'
const HTML = '<link rel="manifest" href="/manifest.webmanifest">'

let store: Store
let pairing: Pairing
let now = 1_000_000
const servers: Server[] = []

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  const s = createServer(handler)
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return (s.address() as AddressInfo).port
}

// fetch は Host を変更できないため node:http を使う
const call = (port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const r = request({ port, host: '127.0.0.1', method, path, headers }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c)).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }))
    })
    r.on('error', reject).end(body)
  })

beforeEach(() => {
  store = new Store(':memory:')
  pairing = new Pairing(() => now)
})
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
  store.close()
})

describe('公開側', () => {
  let port: number
  const base = { Host: 'home.duckdns.org:8443' }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    call(port, 'POST', path, { ...base, Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, JSON.stringify(body))
  const sync = { serverId: null, cursor: 0, changes: [] }

  beforeEach(async () => {
    const asset = (body: string, type: string) => ({ body: Buffer.from(body), type, immutable: false })
    port = await listen(
      createApp({
        store, pairing, origin: ORIGIN, vapidPublicKey: 'k',
        assets: new Map([
          ['/index.html', asset(HTML, 'text/html')],
          ['/manifest.webmanifest', asset('{"start_url":"/"}', 'application/manifest+json')],
        ]),
      }),
    )
  })

  it('登録コードを Cookie に交換し、同期できる。コードは 1 回しか使えない', async () => {
    const code = pairing.issue('A')
    const r = await post('/api/pair', { code, label: 'Android' })
    expect(JSON.parse(r.text)).toEqual({ member: 'A' })
    const cookie = String(r.headers['set-cookie'])
    expect(cookie).toMatch(/^__Host-kakeibo=.+; Path=\/; .*Secure; HttpOnly; SameSite=Strict$/)
    const ok = await post('/api/sync', sync, { Cookie: `x=1; ${cookie.split(';')[0]}` })
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.text).member).toBe('A')
    expect((await post('/api/pair', { code })).status).toBe(410)
  })

  it('未登録、別オリジン、別ホスト、JSON 以外を拒否する', async () => {
    expect((await post('/api/sync', sync)).status).toBe(401)
    expect((await post('/api/sync', sync, { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await post('/api/sync', sync, { Host: '127.0.0.1' })).status).toBe(421)
    const { token } = store.addDevice('A', 'x')
    const auth = { Authorization: `Bearer ${token}` }
    expect((await post('/api/sync', sync, { ...auth, 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await post('/api/sync', { ...sync, cursor: -1 }, auth)).status).toBe(400)
  })

  it('Android アプリは Bearer トークンで使える', async () => {
    const native = (path: string, body: unknown, headers = {}) =>
      call(port, 'POST', path, { ...base, 'Content-Type': 'application/json', ...headers }, JSON.stringify(body))
    const paired = await native('/api/pair', { code: pairing.issue('A'), native: true })
    expect(paired.headers['set-cookie']).toBeUndefined()
    const { token } = JSON.parse(paired.text)
    expect((await native('/api/sync', sync, { Authorization: `Bearer ${token}` })).status).toBe(200)
  })

  it('登録の失敗が続いたら、正しいコードも一時的に拒否する', async () => {
    const code = pairing.issue('A')
    for (let i = 0; i < 10; i++) await post('/api/pair', { code: 'AAAAAAAAAA' })
    expect((await post('/api/pair', { code })).status).toBe(429)
  })

  it('登録コードを manifest の start_url へ引き継ぐ。不正な値は無視する', async () => {
    const code = pairing.issue('A')
    expect((await call(port, 'GET', `/?pair=${code}`, base)).text).toContain(`/manifest.webmanifest?pair=${code}"`)
    const m = JSON.parse((await call(port, 'GET', `/manifest.webmanifest?pair=${code}`, base)).text)
    expect(m).toMatchObject({ id: '/', start_url: `/?pair=${code}` })
    expect((await call(port, 'GET', '/?pair=%22%3E%3Cscript%3E', base)).text).toBe(HTML)
    expect((await call(port, 'GET', '/../server/main.ts', base)).status).toBe(404)
  })
})

describe('管理画面', () => {
  let port: number
  let configured = true
  const configure = vi.fn(async () => {})

  beforeEach(async () => {
    configured = true
    configure.mockReset()
    // 待ち受けポートが決まってから、Host の検証に使うポートを確定させる
    let handler: ReturnType<typeof createAdmin>
    port = await listen((q, s) => void handler(q, s))
    handler = createAdmin({ port, store, pairing, configure, status: () => ({ configured, ready: true, origin: ORIGIN, message: '' }) })
  })
  const form = (path: string, body: string, headers: Record<string, string> = {}) =>
    call(port, 'POST', path, { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, ...headers }, body)

  it('QR を表示し、名前をエスケープする', async () => {
    const r = await form('/pair', 'member=%3Cb%3E')
    expect(r.text).toContain('<svg')
    expect(r.text).toContain('&#60;b&#62;')
    expect(r.text).not.toContain('<b>')
  })

  it('他のサイトや別ホスト名からの操作を拒否する', async () => {
    expect((await form('/pair', 'member=A', { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await form('/pair', 'member=A', { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` })).status).toBe(421)
  })

  it('DuckDNS の設定を検証する', async () => {
    configured = false
    expect((await call(port, 'GET', '/', { Host: `127.0.0.1:${port}` })).text).toContain('DuckDNS')
    expect((await form('/setup', 'duckName=a.b&duckToken=x')).status).toBe(400)
    const token = '12345678-1234-1234-1234-123456789abc'
    expect((await form('/setup', `duckName=https://Home1.duckdns.org&duckToken=${token}`)).status).toBe(303)
    expect(configure).toHaveBeenCalledWith({ duckName: 'home1', duckToken: token })
  })
})
