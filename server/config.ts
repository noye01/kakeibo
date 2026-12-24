import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDuckName } from './duckdns'

export interface Config {
  duckName: string
  duckToken: string
}

export const parseConfig = (v: { duckName?: unknown; duckToken?: unknown }): Config | null => {
  const name = String(v.duckName ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.duckdns\.org\/?$/, '')
  const token = String(v.duckToken ?? '').trim()
  return isDuckName(name) && /^[0-9a-f-]{36}$/i.test(token) ? { duckName: name, duckToken: token } : null
}

const file = (dir: string) => join(dir, 'config.json')

export const loadConfig = (dir: string): Config | null =>
  existsSync(file(dir)) ? parseConfig(JSON.parse(readFileSync(file(dir), 'utf8'))) : null

export const saveConfig = (dir: string, c: Config) =>
  writeFileSync(file(dir), JSON.stringify(c, null, 2), { mode: 0o600 })
