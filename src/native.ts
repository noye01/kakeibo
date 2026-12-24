import type { Repository } from './db/repository'
import type { RawNotice } from './domain/notice'

/** Android アプリ版が WebView に公開する機能 (android/.../NativeBridge.kt)。Web 版では undefined */
interface NativeBridge {
  /** 未処理の決済通知 (RawNotice[] の JSON) */
  pendingNotices(): string
  /** 取り込みが済んだ通知を削除する (id[] の JSON) */
  ackNotices(idsJson: string): void
  hasNoticeAccess(): boolean
  openNoticeSettings(): void
  openAppSettings(): void
  saveFile(name: string, mimeType: string, content: string): void
}

declare global {
  interface Window {
    KakeiboNative?: NativeBridge
  }
}

export const native = window.KakeiboNative

/** ネイティブ側が新しい通知を保存したときに発火するイベント */
const NOTICE_EVENT = 'kakeibo:notice'

/** 未処理の決済通知を取り込み、以後も届くたびに取り込む。戻り値で停止する */
export const startNoticeIngestion = (repo: Pick<Repository, 'ingestNotices'>): (() => void) => {
  if (!native) return () => {}
  let queue = Promise.resolve()
  const run = () => {
    queue = queue
      .then(async () => {
        const notices = JSON.parse(native.pendingNotices()) as RawNotice[]
        if (notices.length === 0) return
        await repo.ingestNotices(notices)
        // 保存が確定してから削除する。途中で終了しても、次回同じ通知を取り込み直せる
        native.ackNotices(JSON.stringify(notices.map((n) => n.id)))
      })
      .catch(console.error)
  }
  run()
  window.addEventListener(NOTICE_EVENT, run)
  return () => window.removeEventListener(NOTICE_EVENT, run)
}
