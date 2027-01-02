import { request } from './transport'

export const pushSupported = (): boolean => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const subscribe = async () => {
  const reg = await navigator.serviceWorker.ready
  const { status, body } = await request('GET', '/api/push/key')
  if (status !== 200) throw new Error('通知の準備ができていません')
  const applicationServerKey = (body as { publicKey: string }).publicKey
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  const res = await request('POST', '/api/push/subscription', { endpoint: sub.endpoint })
  if (res.status !== 200) throw new Error('通知を登録できませんでした')
}

/** 許可を求めて通知を登録する。iOS ではボタンの操作から呼ぶ必要がある */
export const enablePush = async (): Promise<NotificationPermission> => {
  const permission = await Notification.requestPermission()
  if (permission === 'granted') await subscribe()
  return permission
}

/** 宛先が変わっていることがあるため、許可済みなら起動時に登録し直す */
export const refreshPush = async (): Promise<void> => {
  if (pushSupported() && Notification.permission === 'granted') await subscribe()
}
