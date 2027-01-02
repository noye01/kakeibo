import { X509Certificate } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import acme from 'acme-client'
import type { DuckDns } from './duckdns'

export interface Certificate {
  key: string
  cert: string
}

/** 有効期間の残りが 1/3 を切ったら更新する。発行元が有効期間を短くしても追従できる */
export const needsRenewal = (pem: string, hostname: string, now: number): boolean => {
  const c = new X509Certificate(pem)
  const from = Date.parse(c.validFrom)
  const to = Date.parse(c.validTo)
  return c.checkHost(hostname) === undefined || to - now < (to - from) / 3
}

export const isUsable = (pem: string, hostname: string, now: number): boolean => {
  const c = new X509Certificate(pem)
  return c.checkHost(hostname) !== undefined && Date.parse(c.validTo) > now
}

export const loadCertificate = (dir: string): Certificate | null => {
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
  return existsSync(key) && existsSync(cert)
    ? { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') }
    : null
}

const TXT_WAIT_MS = 2 * 60_000

/** 検証用 TXT レコードが見えるまで待つ。見えなくても発行元の検証に委ねる */
const waitForTxt = async (name: string, value: string) => {
  const resolver = new Resolver({ timeout: 3000, tries: 1 })
  resolver.setServers(['1.1.1.1', '8.8.8.8'])
  for (const deadline = Date.now() + TXT_WAIT_MS; Date.now() < deadline; ) {
    const records = await resolver.resolveTxt(name).catch(() => [])
    if (records.some((r) => r.join('') === value)) return
    await sleep(5000)
  }
}

/** DNS-01 で証明書を取得する。PC をインターネットに公開する必要はない */
export const issueCertificate = async (dir: string, dns: DuckDns, directoryUrl: string): Promise<Certificate> => {
  mkdirSync(dir, { recursive: true })
  const accountPath = join(dir, 'account.pem')
  if (!existsSync(accountPath)) writeFileSync(accountPath, await acme.crypto.createPrivateEcdsaKey(), { mode: 0o600 })
  const client = new acme.Client({ directoryUrl, accountKey: readFileSync(accountPath) })
  const [key, csr] = await acme.crypto.createCsr({ commonName: dns.hostname }, await acme.crypto.createPrivateEcdsaKey())
  const cert = await client.auto({
    csr,
    termsOfServiceAgreed: true,
    challengePriority: ['dns-01'],
    skipChallengeVerification: true,
    challengeCreateFn: async (_authz, _challenge, value) => {
      await dns.setTxt(value)
      await waitForTxt(`_acme-challenge.${dns.hostname}`, value)
    },
    challengeRemoveFn: () => dns.clearTxt(),
  })
  const result = { key: key.toString(), cert }
  writeFileSync(join(dir, 'key.pem'), result.key, { mode: 0o600 })
  writeFileSync(join(dir, 'cert.pem'), result.cert)
  return result
}
