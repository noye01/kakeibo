import type { IncomingMessage, ServerResponse } from 'node:http'
import qrcode from 'qrcode-generator'
import { parseConfig, type Config } from './config'
import type { Pairing } from './pairing'
import type { Store } from './store'

export interface AdminOptions {
  port: number
  store: Store
  pairing: Pairing
  status: () => { configured: boolean; ready: boolean; origin: string | null; message: string }
  /** 設定を検証して保存し、サーバーを立ち上げる。失敗時は例外 */
  configure: (c: Config) => Promise<void>
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const time = (t: number | null) => (t === null ? 'なし' : new Date(t).toLocaleString('ja-JP'))

const layout = (body: string) => `<!doctype html><html lang="ja"><meta charset="utf-8"><title>家計簿サーバー</title>
<meta name="viewport" content="width=device-width">
<style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:32px auto;padding:0 16px}
input{font:inherit;padding:8px;width:100%;box-sizing:border-box;margin:4px 0 12px}button{font:inherit;padding:8px 16px}
.qr{background:#fff;padding:16px;width:fit-content}.error{color:#c8372d}td,th{text-align:left;padding:6px 12px 6px 0}</style>
<h1>家計簿サーバー</h1>${body}</html>`

const readForm = async (req: IncomingMessage) => {
  let s = ''
  for await (const c of req) {
    s += c
    if (s.length > 10_000) throw new Error('入力が長すぎます')
  }
  return new URLSearchParams(s)
}

/** この PC のブラウザからだけ開ける管理画面。127.0.0.1 で待ち受ける */
export const createAdmin = (o: AdminOptions) => {
  const hosts = [`127.0.0.1:${o.port}`, `localhost:${o.port}`]

  const setupForm = (error = '') => `<p>DuckDNS の画面に表示される名前とトークンを貼り付けてください。</p>
${error && `<p class="error">${esc(error)}</p>`}
<form method="post" action="/setup"><label>名前 (domain)<input name="duckName" required autocomplete="off"></label>
<label>トークン (token)<input name="duckToken" required autocomplete="off"></label><button>設定する</button></form>`

  const home = () => {
    const s = o.status()
    if (!s.configured) return setupForm()
    const devices = o.store.listDevices()
    return `<p>${esc(s.message)}</p>
${s.ready ? `<h2>スマホを登録する</h2><form method="post" action="/pair"><label>使う人の名前<input name="member" required maxlength="20"></label><button>QR を表示</button></form>` : '<meta http-equiv="refresh" content="10">'}
<h2>登録済みの端末</h2>${devices.length === 0 ? '<p>まだありません</p>' : `<table><tr><th>利用者</th><th>端末</th><th>最終同期</th><th></th></tr>
${devices.map((d) => `<tr><td>${esc(d.member)}</td><td>${esc(d.label)}</td><td>${time(d.lastSyncAt)}</td><td><form method="post" action="/remove"><input type="hidden" name="id" value="${esc(d.id)}"><button>登録を取り消す</button></form></td></tr>`).join('')}</table>`}`
  }

  const pair = (member: string) => {
    const { origin, ready } = o.status()
    if (!origin || !ready) return '<p class="error">まだ準備中です。</p><p><a href="/">戻る</a></p>'
    const code = o.pairing.issue(member)
    const qr = qrcode(0, 'M')
    qr.addData(`${origin}/?pair=${code}`)
    qr.make()
    return `<h2>${esc(member)} さんのスマホで読み取ってください</h2><div class="qr">${qr.createSvgTag({ cellSize: 6, margin: 0 })}</div>
<p>自宅の Wi-Fi に接続して読み取り、ホーム画面に追加してから開きます。10 分間、1 回だけ使えます。</p>
<p>コードの入力を求められた場合: <strong>${code}</strong></p><p><a href="/">戻る</a></p>`
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: string) => {
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        'Referrer-Policy': 'same-origin',
      })
      res.end(layout(body))
    }
    const redirect = () => {
      res.writeHead(303, { Location: '/' })
      res.end()
    }
    try {
      if (!hosts.includes(req.headers.host ?? '')) return send(421, '<p>ホスト名が一致しません。</p>')
      if (req.method === 'GET' && req.url === '/') return send(200, home())
      if (req.method !== 'POST') return send(404, '<p>見つかりません。</p>')
      // 他のサイトを開いたブラウザから操作されるのを防ぐ
      if (req.headers.origin !== `http://${req.headers.host}`) return send(403, '<p>許可されていない操作です。</p>')
      const form = await readForm(req)
      switch (req.url) {
        case '/setup': {
          const c = parseConfig({ duckName: form.get('duckName'), duckToken: form.get('duckToken') })
          if (!c) return send(400, setupForm('名前かトークンの形式が正しくありません。'))
          try {
            await o.configure(c)
          } catch (e) {
            return send(400, setupForm((e as Error).message))
          }
          return redirect()
        }
        case '/pair': {
          const member = form.get('member')?.trim().slice(0, 20)
          return member ? send(200, pair(member)) : redirect()
        }
        case '/remove':
          o.store.removeDevice(form.get('id') ?? '')
          return redirect()
        default:
          return send(404, '<p>見つかりません。</p>')
      }
    } catch (e) {
      console.error('管理画面の処理に失敗:', e)
      if (!res.headersSent) send(500, '<p>内部エラー</p>')
    }
  }
}
