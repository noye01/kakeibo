import { liveQuery } from 'dexie'
import { db } from '../db/db'
import { today } from '../domain/date'
import { native, nativePair, nativeSync } from '../native'
import { repo } from '../ui/repo'
import { registerMember, SyncError, type Send, type SyncFailure } from './engine'
import { syncExclusively } from './lock'
import { refreshPush } from './push'
import { webSend } from './transport'

/** 家計簿サーバーが配信する版と Android 版だけが同期する。GitHub Pages 版は端末内だけで使う */
export const sharing = import.meta.env.MODE === 'home' || import.meta.env.MODE === 'android'

const INTERVAL_MS = 30_000
const SAVE_DELAY_MS = 800
/** 定期取引の生成を、同期の完了を待って遅らせる上限 */
const RECURRING_WAIT_MS = 3000

export interface SyncStatus {
  running: boolean
  failure: SyncFailure | null
}

let status: SyncStatus = { running: false, failure: null }
const listeners = new Set<() => void>()
const setStatus = (next: SyncStatus) => {
  status = next
  for (const l of listeners) l()
}
export const syncStatus = {
  get: () => status,
  subscribe: (l: () => void) => {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
}

const send: Send = native ? (_path, body) => nativeSync(body) : webSend

let current: Promise<void> | null = null

/** 同期する。失敗は例外にせず、状態として残す */
export const syncNow = (): Promise<void> => {
  current ??= (async () => {
    if (!(await db.meta.get('sync'))) return
    setStatus({ ...status, running: true })
    let failure: SyncFailure | null = null
    try {
      await syncExclusively(db, send)
    } catch (e) {
      failure = e instanceof SyncError ? e.reason : 'failed'
      if (failure === 'failed') console.error(e)
    }
    setStatus({ running: false, failure })
  })().finally(() => {
    current = null
  })
  return current
}

const deviceLabel = () => {
  const ua = navigator.userAgent
  if (native) return 'Android アプリ'
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'パソコン'
}

/** 登録コードを使ってこの端末を登録し、最初の同期を行う。origin は Android 版でだけ使う */
export const pair = async (code: string, origin = ''): Promise<void> => {
  let res: Awaited<ReturnType<Send>>
  try {
    res = native
      ? await nativePair(origin, code, deviceLabel())
      : await webSend('/api/pair', { code, label: deviceLabel() })
  } catch {
    throw new Error('自宅の PC に接続できません。自宅の Wi-Fi に接続し、PC が起動していることを確認してください。')
  }
  const body = res.body as { member?: string; error?: string }
  if (res.status !== 200 || !body.member) throw new Error(body.error ?? '登録できませんでした。')
  await registerMember(db, body.member)
  await syncNow()
}

const applyRecurring = () => repo.applyRecurring(today()).catch(console.error)

/** 起動時に呼ぶ。以後、前面への復帰・オンライン復帰・保存・一定間隔で同期する。戻り値で停止する */
export const startSync = (): (() => void) => {
  if (!sharing) {
    void applyRecurring()
    return () => {}
  }
  const syncThenGenerate = async () => {
    await Promise.race([syncNow(), new Promise((r) => setTimeout(r, RECURRING_WAIT_MS))])
    await applyRecurring()
  }
  void syncThenGenerate().then(() => {
    if (!native) refreshPush().catch(() => {}) // 自宅の外では登録し直せない。次の起動時に再試行する
  })

  const onVisible = () => {
    if (document.visibilityState === 'visible') void syncThenGenerate()
  }
  const onOnline = () => void syncNow()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  const interval = setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, INTERVAL_MS)

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const saved = liveQuery(() => db.outbox.count()).subscribe((n) => {
    clearTimeout(saveTimer)
    if (n > 0) saveTimer = setTimeout(() => void syncNow(), SAVE_DELAY_MS)
  })
  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
    clearInterval(interval)
    clearTimeout(saveTimer)
    saved.unsubscribe()
  }
}
