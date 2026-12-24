import { mkdirSync } from 'node:fs'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { join } from 'node:path'
import { createAdmin } from './admin'
import { createApp } from './app'
import { backupDaily } from './backup'
import { isUsable, issueCertificate, loadCertificate, needsRenewal, type Certificate } from './certificate'
import { loadConfig, saveConfig, type Config } from './config'
import { DuckDns, findLanAddress } from './duckdns'
import { Pairing } from './pairing'
import { createPushSender, loadVapidKeys, sendDueNotifications } from './push'
import type { Asset } from './static'
import { Store } from './store'

const TICK_MS = 30_000
/** タイマーがこれ以上遅れたら、PC がスリープから復帰したとみなす */
const RESUME_GAP_MS = 3 * TICK_MS
const ADDRESS_INTERVAL_MS = 5 * 60_000
/** 発行元の失敗回数制限 (1 時間あたり) を超えない間隔 */
const CERT_RETRY_MS = 20 * 60_000

export interface RuntimeOptions {
  dataDir: string
  assets: Map<string, Asset>
  port: number
  adminPort: number
  acmeDirectoryUrl: string
  appOrigins?: string[]
}

const localDate = (t: number) => {
  const d = new Date(t)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

export class Runtime {
  readonly store: Store
  private readonly pairing = new Pairing()
  private readonly o: RuntimeOptions
  private config: Config | null
  private dns: DuckDns | null = null
  private address: string | null = null
  private https: HttpsServer | null = null
  private admin: HttpServer | null = null
  private timer: NodeJS.Timeout | null = null
  private message = '準備しています。証明書の取得には数分かかることがあります。'
  private lastTick = Date.now()
  private nextAddressCheck = 0
  private nextCertCheck = 0
  private busy = false

  constructor(o: RuntimeOptions) {
    this.o = o
    mkdirSync(o.dataDir, { recursive: true })
    this.store = new Store(join(o.dataDir, 'kakeibo.sqlite'))
    this.config = loadConfig(o.dataDir)
    if (this.config) this.dns = new DuckDns(this.config.duckName, this.config.duckToken)
  }

  private get origin() {
    return this.dns ? `https://${this.dns.hostname}:${this.o.port}` : null
  }

  async start() {
    this.admin = createHttpServer(
      createAdmin({
        port: this.o.adminPort,
        store: this.store,
        pairing: this.pairing,
        status: () => ({
          configured: this.config !== null,
          ready: this.https !== null,
          origin: this.origin,
          message: this.message,
        }),
        configure: (c) => this.configure(c),
      }),
    )
    await new Promise<void>((resolve, reject) => {
      this.admin!.once('error', reject).listen(this.o.adminPort, '127.0.0.1', resolve)
    })
    this.store.scheduleNotifyAll()
    void this.tick()
    this.timer = setInterval(() => void this.tick(), TICK_MS)
  }

  async stop() {
    if (this.timer) clearInterval(this.timer)
    for (const s of [this.admin, this.https]) {
      s?.closeAllConnections()
      await new Promise<void>((r) => (s ? s.close(() => r()) : r()))
    }
    this.store.close()
  }

  private async configure(c: Config) {
    const address = await findLanAddress()
    if (!address) throw new Error('自宅のネットワークに接続されていません')
    const dns = new DuckDns(c.duckName, c.duckToken)
    await dns.setAddress(address)
    saveConfig(this.o.dataDir, c)
    this.config = c
    this.dns = dns
    this.address = address
    void this.tick()
  }

  private async tick() {
    const now = Date.now()
    if (now - this.lastTick > RESUME_GAP_MS) {
      this.store.scheduleNotifyAll()
      this.nextAddressCheck = 0
      this.nextCertCheck = Math.min(this.nextCertCheck, now)
    }
    this.lastTick = now
    if (this.busy) return
    this.busy = true
    try {
      const run = async (name: string, fn: () => unknown) => {
        try {
          await fn()
        } catch (e) {
          this.message = `${name}に失敗しました: ${(e as Error).message}。自動で再試行します。`
          console.error(this.message)
        }
      }
      await run('バックアップ', () => backupDaily(this.store, join(this.o.dataDir, 'backups'), localDate(now)))
      if (!this.dns) return
      if (now >= this.nextAddressCheck) await run('DuckDNS の更新', () => this.updateAddress())
      if (now >= this.nextCertCheck) await run('証明書の準備', () => this.updateCertificate())
      if (this.https) await sendDueNotifications(this.store, this.sendPush!)
    } finally {
      this.busy = false
    }
  }

  private async updateAddress() {
    const address = await findLanAddress()
    if (!address) throw new Error('自宅のネットワークに接続されていません')
    if (address !== this.address) {
      await this.dns!.setAddress(address)
      this.address = address
    }
    this.nextAddressCheck = Date.now() + ADDRESS_INTERVAL_MS
  }

  private async updateCertificate() {
    const dir = join(this.o.dataDir, 'cert')
    const now = Date.now()
    const { hostname } = this.dns!
    this.nextCertCheck = now + CERT_RETRY_MS
    const saved = loadCertificate(dir)
    if (saved && isUsable(saved.cert, hostname, now) && !this.https) await this.listen(saved)
    if (saved && !needsRenewal(saved.cert, hostname, now)) return
    const issued = await issueCertificate(dir, this.dns!, this.o.acmeDirectoryUrl)
    if (this.https) this.https.setSecureContext(issued)
    else await this.listen(issued)
  }

  private sendPush: ReturnType<typeof createPushSender> | null = null

  private async listen(cert: Certificate) {
    const vapid = loadVapidKeys(this.store)
    this.sendPush = createPushSender(vapid, `https://${this.dns!.hostname}`)
    const server = createHttpsServer(
      cert,
      createApp({
        store: this.store,
        pairing: this.pairing,
        assets: this.o.assets,
        vapidPublicKey: vapid.publicKey,
        origin: this.origin!,
        appOrigins: this.o.appOrigins,
      }),
    )
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(this.o.port, '0.0.0.0', resolve)
    })
    this.https = server
    this.message = `動作中: ${this.origin}`
    console.log(this.message)
  }
}
