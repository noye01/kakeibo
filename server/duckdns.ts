import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'

export const isDuckName = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(v)

export const isPrivateIPv4 = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)

/** 既定の経路で使われるアドレスを調べる。UDP の connect は経路を決めるだけで、パケットを送らない */
const defaultRouteAddress = () =>
  new Promise<string | null>((resolve) => {
    const s = createSocket('udp4')
    s.on('error', () => resolve(null))
    s.connect(53, '192.0.2.1', () => {
      resolve(s.address().address)
      s.close()
    })
  })

export const findLanAddress = async (): Promise<string | null> => {
  const candidates = Object.values(networkInterfaces())
    .flatMap((a) => a ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && isPrivateIPv4(a.address))
    .map((a) => a.address)
  const preferred = await defaultRouteAddress()
  return preferred && candidates.includes(preferred) ? preferred : (candidates[0] ?? null)
}

export class DuckDns {
  readonly hostname: string
  private readonly name: string
  private readonly token: string
  private readonly fetchFn: typeof fetch

  constructor(name: string, token: string, fetchFn: typeof fetch = fetch) {
    this.name = name
    this.token = token
    this.fetchFn = fetchFn
    this.hostname = `${name}.duckdns.org`
  }

  private async update(params: Record<string, string>) {
    const q = new URLSearchParams({ domains: this.name, token: this.token, ...params })
    let body: string
    try {
      const res = await this.fetchFn(`https://www.duckdns.org/update?${q}`, { signal: AbortSignal.timeout(20_000) })
      body = (await res.text()).trim()
    } catch {
      // 例外のメッセージや cause に、トークンを含む URL が入る可能性があるため引き継がない
      throw new Error('DuckDNS に接続できません')
    }
    if (!body.startsWith('OK')) throw new Error('DuckDNS に拒否されました。名前とトークンを確認してください')
  }

  setAddress(ip: string) {
    return this.update({ ip })
  }

  setTxt(value: string) {
    return this.update({ txt: value })
  }

  clearTxt() {
    return this.update({ txt: '', clear: 'true' })
  }
}
