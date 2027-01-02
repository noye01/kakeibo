/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { db } from './db/db'
import { syncExclusively } from './sync/lock'
import { webSend } from './sync/transport'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> }

void self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

const shell = createHandlerBoundToURL('index.html')
registerRoute(
  new NavigationRoute(async (o) => {
    // 未登録の端末では、登録コードを含む manifest をサーバーから受け取る (server/app.ts)。
    // iPhone では登録後もこの URL から起動するため、登録済みなら外出先でも開けるようにキャッシュを使う
    if (o.url.searchParams.has('pair') && !(await db.meta.get('sync'))) {
      try {
        return await fetch(o.request)
      } catch {
        // 下でキャッシュを返す
      }
    }
    return shell(o)
  }),
)

const TAG = 'kakeibo-sync'

// iOS では、通知を表示しない受信が続くと購読が取り消される。同期の成否にかかわらず必ず表示する
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const ok = await syncExclusively(db, webSend).then(() => true, () => false)
      await self.registration.showNotification('家計簿', {
        tag: TAG,
        icon: 'pwa-192.png',
        body: ok ? '自宅の PC と同期しました' : '自宅の Wi-Fi でタップすると同期します',
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window' })
      // 前面に戻った画面は、自動で同期する (sync/client.ts)
      await (open ? open.focus() : self.clients.openWindow(self.registration.scope))
    })(),
  )
})
