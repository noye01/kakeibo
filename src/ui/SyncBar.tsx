import { syncNow } from '../sync/client'
import { useSync } from './hooks'

const time = (ms: number) =>
  new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 最終同期時刻と未送信件数。タップすると同期する。未登録の端末では表示しない */
export function SyncBar() {
  const { state, unsent, running, failure } = useSync()
  if (!state) return null
  const parts = [state.lastSyncAt === null ? '未同期' : `最終同期 ${time(state.lastSyncAt)}`]
  if (unsent > 0) parts.push(`未送信 ${unsent} 件`)
  if (state.revoked) parts.push('端末の再登録が必要です')
  else if (failure === 'failed') parts.push('同期エラー')
  else if (failure === 'offline') parts.push('PC に未接続')
  return (
    <button type="button" className={state.revoked || failure === 'failed' ? 'sync-bar error' : 'sync-bar'} onClick={() => void syncNow()} disabled={running}>
      {running ? '同期中…' : parts.join(' ・ ')}
    </button>
  )
}
