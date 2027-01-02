import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import { db } from './db/db'
import './index.css'
import { ingestPendingNotices, native } from './native'
import { syncNow } from './sync/client'
import { applyBundledFaces } from './ui/bundledFaces'
import { repo } from './ui/repo'

// Android 版は画面を APK に同梱しているため、Service Worker は使わない
if (import.meta.env.MODE !== 'android') registerSW({ immediate: true })

const start = () => {
  // Android 版が画面を表示せずに同期するとき (android/.../SyncJobService.kt)
  if (native && location.hash === '#background') {
    ingestPendingNotices(repo)
      .then(syncNow)
      .catch(console.error)
      .finally(() => native!.backgroundDone())
    return
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  applyBundledFaces(() => db.accounts.toArray()).catch(console.error)
}
// 初回起動で、データベースを作り終える前に始めた書き込みは、途中で確定してエラーになることがある
db.open().catch(console.error).finally(start)
