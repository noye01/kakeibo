import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBack } from './back'
import { reducedMotion } from './glass'

const CLOSE_MS = 220
/** これ以上、下へ引くと閉じる (px) */
const DRAG_TO_CLOSE = 80

interface Props {
  label: string
  onClose: () => void
  /** close は、閉じる動きのあとで onClose を呼ぶ */
  children: (close: () => void) => ReactNode
}

/** 下から出るシート。つまみを下へ引く、外側を押す、Esc、端末の「戻る」で閉じる */
export function Sheet({ label, onClose, children }: Props) {
  const scrim = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const grab = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ from: number; by: number } | null>(null)
  const dragged = useRef(false)
  const [closing, setClosing] = useState(false)

  const close = () => {
    if (closing) return
    setClosing(true)
    if (reducedMotion()) return onClose()
    const from = `0 ${drag.current?.by ?? 0}px`
    panel.current!.animate({ translate: [from, '0 100%'] }, { duration: CLOSE_MS, easing: 'ease-in', fill: 'forwards' })
    scrim.current!.animate({ opacity: [1, 0] }, { duration: CLOSE_MS, fill: 'forwards' })
    setTimeout(onClose, CLOSE_MS)
  }
  useBack(!closing, close)

  useEffect(() => {
    const last = document.activeElement as HTMLElement | null
    const app = document.querySelector<HTMLElement>('.app')!
    app.inert = true
    document.documentElement.classList.add('locked')
    grab.current!.focus({ preventScroll: true })
    return () => {
      app.inert = false
      document.documentElement.classList.remove('locked')
      if (last?.isConnected) last.focus({ preventScroll: true })
    }
  }, [])

  // 種類を選んだあとなど、選択中のボタンが消えたときも、キーボード操作をシートの中に留める
  useEffect(() => {
    if (!scrim.current!.contains(document.activeElement)) grab.current!.focus({ preventScroll: true })
  })
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
    if (e.key !== 'Tab') return
    const items = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, summary')].filter((x) => x.offsetParent !== null)
    const edge = e.shiftKey ? items[0] : items.at(-1)
    if (document.activeElement !== edge) return
    e.preventDefault()
    ;(e.shiftKey ? items.at(-1) : items[0])?.focus()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const move = (by: number) => {
    drag.current!.by = Math.max(0, by)
    panel.current!.style.translate = `0 ${drag.current!.by}px`
  }
  const release = () => {
    if (!drag.current) return
    const { by } = drag.current
    dragged.current = by > 6
    if (by > DRAG_TO_CLOSE) return close()
    drag.current = null
    panel.current!.style.translate = ''
  }

  return createPortal(
    <div ref={scrim} className="scrim" style={closing ? { pointerEvents: 'none' } : undefined} onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={label}>
        <button
          ref={grab} type="button" className="grab" aria-label="閉じる"
          onPointerDown={(e) => { drag.current = { from: e.clientY, by: 0 }; e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={(e) => drag.current && move(e.clientY - drag.current.from)}
          onPointerUp={release}
          onPointerCancel={release}
          onClick={() => (dragged.current ? (dragged.current = false) : close())}
        />
        {children(close)}
      </div>
    </div>,
    document.body,
  )
}
