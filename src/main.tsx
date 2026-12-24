import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import './index.css'
import { ingestPendingNotices, native } from './native'
import { syncNow } from './sync/client'
import { repo } from './ui/repo'

// Android 版は画面を APK に同梱しているため、Service Worker は使わない
if (import.meta.env.MODE !== 'android') registerSW({ immediate: true })

// Android 版が画面を表示せずに同期するとき (android/.../SyncJobService.kt)
if (native && location.hash === '#background') {
  ingestPendingNotices(repo)
    .then(syncNow)
    .catch(console.error)
    .finally(() => native!.backgroundDone())
} else
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
