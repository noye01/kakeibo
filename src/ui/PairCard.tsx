import { useEffect, useRef, useState } from 'react'
import { native } from '../native'
import { pair } from '../sync/client'
import { useSync } from './hooks'

/** 登録用の URL (https://…/?pair=コード) から読み取った内容 */
interface Invitation {
  origin: string
  code: string
}

const parseInvitation = (link: string): Invitation | null => {
  try {
    const url = new URL(link)
    const code = url.searchParams.get('pair')
    return code ? { origin: url.origin, code } : null
  } catch {
    return null
  }
}

/** 開いた URL に登録コードがあれば取り出す。URL には残さない */
const takeFromLocation = (): Invitation | null => {
  const found = parseInvitation(location.href)
  if (found) history.replaceState(null, '', location.pathname)
  return found
}
const fromLocation = native ? null : takeFromLocation()

const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

const ua = navigator.userAgent
const isIos = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
const isAndroid = /Android/.test(ua)

const androidAppLink = ({ origin, code }: Invitation) =>
  `intent://pair?${new URLSearchParams({ origin, code })}#Intent;scheme=kakeibo;package=io.github.noye01.kakeibo;end`

export function PairCard() {
  const { state, loaded } = useSync()
  const [invitation, setInvitation] = useState(fromLocation)
  const [manual, setManual] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)
  const needed = loaded && (!state || state.revoked)

  const run = async (i: Invitation) => {
    setBusy(true)
    setError('')
    try {
      await pair(i.code, i.origin)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setInvitation(null) // コードは 1 回しか使えない
      setBusy(false)
    }
  }

  // QR から Android アプリが開かれたとき
  useEffect(() => {
    if (!native) return
    const take = () => {
      const i = parseInvitation(native!.takePairingLink())
      if (i) setInvitation(i)
    }
    take()
    window.addEventListener('kakeibo:pair', take)
    return () => window.removeEventListener('kakeibo:pair', take)
  }, [])

  // ホーム画面から開いたときは、QR を読んだ時点で登録の意思があるため、操作なしで登録する
  useEffect(() => {
    if (!needed || !invitation || started.current || native || !isStandalone()) return
    started.current = true
    void run(invitation)
  }, [needed, invitation])

  if (native && invitation)
    return (
      <div className="card pair">
        <h3>家計簿の共有</h3>
        <p>
          <strong>{new URL(invitation.origin).host}</strong> の PC と家計簿を共有しますか? この端末の家計簿の内容が、その PC に送られます。
        </p>
        <div className="row-actions">
          <button type="button" disabled={busy} onClick={() => run(invitation)}>
            {busy ? '登録中…' : '共有する'}
          </button>
          <button type="button" disabled={busy} onClick={() => setInvitation(null)}>キャンセル</button>
        </div>
      </div>
    )
  // Android アプリは共有せずに単独でも使えるため、案内は設定画面 (SharingSection) にだけ置く
  if (!needed || (native && !error && !state?.revoked)) return null

  return (
    <div className="card pair">
      <h3>{state?.revoked ? '端末の再登録' : 'この端末を登録'}</h3>
      {busy ? (
        <p>登録中…</p>
      ) : invitation && !isStandalone() ? (
        <>
          {isIos && <p>共有ボタンから「ホーム画面に追加」を選び、追加した「家計簿」を開いてください。登録は自動で完了します。</p>}
          <div className="row-actions">
            {isAndroid && <a className="button" href={androidAppLink(invitation)}>Android アプリで登録</a>}
            <button type="button" onClick={() => run(invitation)}>このブラウザで使う</button>
          </div>
        </>
      ) : native ? (
        <p>PC の管理画面で QR を表示し、カメラで読み取ってください。</p>
      ) : (
        <>
          <p>PC の管理画面で QR を表示し、カメラで読み取ってください。コードを入力して登録することもできます。</p>
          <div className="add-row">
            <input
              placeholder="登録コード" aria-label="登録コード" autoCapitalize="characters" autoComplete="off"
              value={manual} onChange={(e) => setManual(e.target.value)}
            />
            <button type="button" disabled={!manual.trim()} onClick={() => run({ origin: '', code: manual.trim().toUpperCase() })}>登録</button>
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
