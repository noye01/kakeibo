import { useEffect, useEffectEvent } from 'react'
import { native } from '../native'

/** 端末の「戻る」で閉じるもの。最後に開いたものから閉じる */
const stack: Array<() => void> = []
/** 履歴に、戻る操作を受け取るための項目を 1 つ積んでいる */
let guarded = false
/** 自分で history.back() を呼び、popstate を待っている */
let leaving = false

const settle = () => {
  if (leaving || native) return
  if (stack.length > 0 && !guarded) {
    guarded = true
    history.pushState({ guard: true }, '')
  } else if (stack.length === 0 && guarded) {
    guarded = false
    leaving = true
    history.back()
  }
}

/** Android アプリは、履歴を使わずにこれを直接呼ぶ (MainActivity.kt)。閉じるものがなければ false */
window.kakeiboBack = () => {
  const close = stack.at(-1)
  close?.()
  return close !== undefined
}

window.addEventListener('popstate', () => {
  if (leaving) leaving = false
  else {
    guarded = false
    stack.at(-1)?.()
  }
  // 閉じる処理が画面に反映されてから、残りがあればもう一度積む
  setTimeout(settle)
})

/** active の間、戻る操作で close を呼ぶ */
export const useBack = (active: boolean, close: () => void): void => {
  const onBack = useEffectEvent(close)
  useEffect(() => {
    if (!active) return
    const entry = () => onBack()
    stack.push(entry)
    setTimeout(settle)
    return () => {
      stack.splice(stack.indexOf(entry), 1)
      setTimeout(settle)
    }
  }, [active])
}
