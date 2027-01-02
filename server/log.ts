import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { formatWithOptions } from 'node:util'

const MAX_BYTES = 1024 * 1024

/** 画面のない自動起動でも原因を調べられるよう、console の出力をファイルに残す */
export const logToFile = (dir: string) => {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'server.log')
  const write = (...args: unknown[]) => {
    if (existsSync(path) && statSync(path).size > MAX_BYTES) renameSync(path, `${path}.old`)
    appendFileSync(path, `${new Date().toISOString()} ${formatWithOptions({ colors: false }, ...args)}\n`)
  }
  console.log = write
  console.error = write
}
