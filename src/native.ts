import type { Repository } from './db/repository'
import type { RawNotice } from './domain/notice'

/** Android アプリ版が WebView に公開する機能 (android/.../NativeBridge.kt)。Web 版では undefined */
interface NativeBridge {
  /** 未処理の決済通知 (RawNotice[] の JSON) */
  pendingNotices(): string
  /** 取り込みが済んだ通知を削除する (id[] の JSON) */
  ackNotices(idsJson: string): void
  hasNoticeAccess(): boolean
  /** Android が内容を隠したため、メールの通知を読めなかった時刻 (epoch ms)。なければ "0" */
  mailHiddenAt?(): string
  openNoticeSettings(): void
  openAppSettings(): void
  saveFile(name: string, mimeType: string, content: string): void
  /** 家計簿サーバーに端末を登録する。結果は kakeibo:response イベントで返る */
  pair(requestId: string, origin: string, code: string, label: string): void
  /** 登録済みの家計簿サーバーと同期する。結果は kakeibo:response イベントで返る */
  sync(requestId: string, body: string): void
  /** 撮影した画像のファイルを、端末から消す */
  discardPhoto(): void
  /** QR から渡された登録用の URL。なければ空文字。1 回だけ返る */
  takePairingLink(): string
  /** ほかのアプリの「共有」で渡された画像 (base64)。なければ空文字。1 回だけ返る */
  takeSharedImage?(): string
  /** 画面を表示しない同期 (SyncJobService) の完了を知らせる */
  backgroundDone(): void
}

declare global {
  interface Window {
    KakeiboNative?: NativeBridge
    /** 端末の「戻る」を画面に伝える (ui/back.ts) */
    kakeiboBack?: () => boolean
  }
}

export const native = window.KakeiboNative

/** 「共有」で渡された画像を受け取る。アプリを開いている間に渡されたときは kakeibo:share が届く */
export const takeSharedImage = (): File | null => {
  const text = native?.takeSharedImage?.()
  return text ? new File([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], 'shared') : null
}

/** ネイティブ側が新しい通知を保存したときに発火するイベント */
const NOTICE_EVENT = 'kakeibo:notice'

interface NativeResponse {
  requestId: string
  /** サーバーに届かなかった場合は 0 */
  status: number
  body: unknown
}

const callNative = (start: (requestId: string) => void): Promise<{ status: number; body: unknown }> =>
  new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID()
    const onResponse = (e: Event) => {
      const r = (e as CustomEvent<NativeResponse>).detail
      if (r.requestId !== requestId) return
      window.removeEventListener('kakeibo:response', onResponse)
      if (r.status === 0) reject(new Error('家計簿サーバーに接続できません'))
      else resolve(r)
    }
    window.addEventListener('kakeibo:response', onResponse)
    start(requestId)
  })

export const nativePair = (origin: string, code: string, label: string) =>
  callNative((id) => native!.pair(id, origin, code, label))
export const nativeSync = (body: unknown) => callNative((id) => native!.sync(id, JSON.stringify(body)))

/** 未処理の決済通知をすべて取り込む */
export const ingestPendingNotices = async (repo: Pick<Repository, 'ingestNotices'>): Promise<void> => {
  if (!native) return
  const notices = JSON.parse(native.pendingNotices()) as RawNotice[]
  if (notices.length === 0) return
  await repo.ingestNotices(notices)
  // 保存が確定してから削除する。途中で終了しても、次回同じ通知を取り込み直せる
  native.ackNotices(JSON.stringify(notices.map((n) => n.id)))
}

/** 未処理の決済通知を取り込み、以後も届くたびに取り込む。戻り値で停止する */
export const startNoticeIngestion = (repo: Pick<Repository, 'ingestNotices'>): (() => void) => {
  if (!native) return () => {}
  let queue = Promise.resolve()
  const run = () => {
    queue = queue.then(() => ingestPendingNotices(repo)).catch(console.error)
  }
  run()
  window.addEventListener(NOTICE_EVENT, run)
  return () => window.removeEventListener(NOTICE_EVENT, run)
}
