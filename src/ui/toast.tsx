import { useEffect, useSyncExternalStore } from 'react'
import type { Undo } from '../db/repository'
import { Icon } from './icons'
import { repo } from './repo'

interface Notice {
  key: number
  text: string
  undo?: Undo
}

let current: Notice | null = null
let count = 0
const listeners = new Set<() => void>()
const set = (n: Notice | null) => {
  current = n
  listeners.forEach((f) => f())
}

export const notify = (text: string, undo?: Undo): void => set({ key: ++count, text, undo })

/** 操作を実行し、結果と「取り消す」を出す。取り消しは、この操作が変えたデータだけを戻す */
export const act = async (text: string, run: () => Promise<unknown>): Promise<void> => {
  try {
    notify(text, await repo.undoable(run))
  } catch (e) {
    console.error(e)
    notify('保存できませんでした。もう一度お試しください')
  }
}

const SHOW_MS = 5000

export function Toast() {
  const notice = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => current)
  const key = notice?.key
  useEffect(() => {
    if (key === undefined) return
    const timer = setTimeout(() => set(null), SHOW_MS)
    return () => clearTimeout(timer)
  }, [key])
  return (
    <div role="status" className="toasts">
      {notice && (
        <div key={key} className="toast">
          <Icon name="check" className="ok" />
          <span>{notice.text}</span>
          {notice.undo && <button type="button" onClick={() => { void repo.undo(notice.undo!); set(null) }}>取り消す</button>}
        </div>
      )}
    </div>
  )
}
