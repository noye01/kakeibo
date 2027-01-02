import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { Store } from './store'

const KEEP = 30
const PATTERN = /^kakeibo-\d{4}-\d{2}-\d{2}\.sqlite$/

/** その日のバックアップがなければ作り、古いものを消す。作成したら true */
export const backupDaily = (store: Store, dir: string, date: string): boolean => {
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, `kakeibo-${date}.sqlite`)
  if (existsSync(dest)) return false
  const tmp = `${dest}.tmp`
  rmSync(tmp, { force: true })
  store.db.prepare('VACUUM INTO ?').run(tmp)
  renameSync(tmp, dest)
  const old = readdirSync(dir).filter((f) => PATTERN.test(f)).sort().slice(0, -KEEP)
  for (const f of old) rmSync(join(dir, f))
  return true
}

/**
 * バックアップから戻す。サーバーを止めて実行する。
 * ID を新しくすることで、端末が全レコードを再送し、バックアップ後の変更も復元される。
 */
export const restoreBackup = (source: string, dbPath: string): void => {
  const check = new DatabaseSync(source, { readOnly: true })
  try {
    check.prepare('SELECT COUNT(*) FROM records').get()
  } finally {
    check.close()
  }
  if (existsSync(dbPath)) renameSync(dbPath, `${dbPath}.before-restore-${Date.now()}`)
  copyFileSync(source, dbPath)
  const db = new DatabaseSync(dbPath)
  db.prepare("UPDATE meta SET value = ? WHERE key = 'serverId'").run(randomUUID())
  db.close()
}
