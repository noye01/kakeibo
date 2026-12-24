import { randomInt } from 'node:crypto'

const TTL_MS = 10 * 60_000
const MAX_FAILURES = 10
const LENGTH = 10
/** 読み間違えやすい文字を除く */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** QR に入れる 1 回限りの登録コード。再起動で失効する */
export class Pairing {
  private readonly codes = new Map<string, { member: string; expiresAt: number }>()
  private failures: number[] = []
  private readonly clock: () => number

  constructor(clock: () => number = Date.now) {
    this.clock = clock
  }

  issue(member: string): string {
    const now = this.clock()
    for (const [c, v] of this.codes) if (v.expiresAt <= now) this.codes.delete(c)
    const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
    this.codes.set(code, { member, expiresAt: now + TTL_MS })
    return code
  }

  redeem(code: string): { member: string } | 'invalid' | 'limited' {
    const now = this.clock()
    this.failures = this.failures.filter((t) => t > now - TTL_MS)
    if (this.failures.length >= MAX_FAILURES) return 'limited'
    const hit = this.codes.get(code)
    if (!hit || hit.expiresAt <= now) {
      this.failures.push(now)
      return 'invalid'
    }
    this.codes.delete(code)
    return { member: hit.member }
  }
}

export const isPairingCode = (v: unknown): v is string =>
  typeof v === 'string' && new RegExp(`^[${ALPHABET}]{${LENGTH}}$`).test(v)
