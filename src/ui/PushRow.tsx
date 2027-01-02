import { useState } from 'react'
import { native } from '../native'
import { enablePush, pushSupported } from '../sync/push'
import { useSync } from './hooks'

export function PushRow() {
  const [permission, setPermission] = useState(() => (pushSupported() ? Notification.permission : null))
  const [error, setError] = useState('')
  if (permission === null) return null
  if (permission === 'granted') return <p className="note">PC の起動時の同期通知: オン</p>
  if (permission === 'denied')
    return <p className="note">同期通知は拒否されています。端末の設定で、このアプリの通知を許可してください。</p>
  const enable = async () => {
    setError('')
    try {
      setPermission(await enablePush())
    } catch {
      setPermission(Notification.permission === 'granted' ? 'default' : Notification.permission)
      setError('通知を登録できませんでした。自宅の Wi-Fi に接続して、もう一度お試しください。')
    }
  }
  return (
    <>
      <div className="row-actions">
        <button type="button" onClick={enable}>同期通知をオンにする</button>
      </div>
      <p className="note">PC が起動したときに通知を受け取り、アプリを開かなくても同期します。通知に家計の内容は含みません。</p>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

const DISMISSED_KEY = 'kakeibo.pushDismissed'

/** 登録した直後の端末に、同期通知の許可を求める */
export function PushPrompt() {
  const { state } = useSync()
  const [open, setOpen] = useState(
    () => !native && pushSupported() && Notification.permission === 'default' && !localStorage.getItem(DISMISSED_KEY),
  )
  if (!open || !state || state.revoked) return null
  return (
    <div className="card pair">
      <h3>家計簿の自動同期</h3>
      <PushRow />
      <button
        type="button"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, '1')
          setOpen(false)
        }}
      >
        閉じる
      </button>
    </div>
  )
}
