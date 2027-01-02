import { useEffect, useRef } from 'react'
import { reducedMotion, useGlass } from './glass'
import { Icon } from './icons'

const TABS = [['home', 'ホーム', 'home'], ['money', 'お金', 'wallet']] as const
type TabId = (typeof TABS)[number][0]

interface Props {
  active: TabId
  adding: boolean
  onSelect: (id: TabId) => void
  onAdd: () => void
}

/** これ以上動いたら、押したのではなくレンズを引いたとみなす (px) */
const DRAG_FROM = 6

/** 選択中のタブに乗るレンズ。ばねで動き、速さに応じて横に伸びる。指で引いても切り替わる */
export function NavBar({ active, adding, onSelect, onAdd }: Props) {
  const bar = useGlass({ bezel: 20, power: 46, blur: 5 })
  const lens = useGlass({ bezel: 16, power: 34 })
  const spring = useRef({ x: 0, v: 0, to: 0, lift: 0, held: false, frame: 0 })
  const grab = useRef<{ x: number; at: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)
  const index = TABS.findIndex(([id]) => id === active)

  const draw = () => {
    const { x, v, lift } = spring.current
    const stretch = Math.min(0.22, Math.abs(v) / 90)
    lens.current!.style.transform = `translateX(${x}px) scale(${1 + stretch + lift * 0.08}, ${1 - stretch * 0.6 + lift * 0.12})`
  }
  const run = () => {
    const s = spring.current
    if (reducedMotion()) {
      Object.assign(s, { x: s.to, v: 0, lift: 0 })
      return draw()
    }
    if (s.frame) return
    const step = () => {
      const lift = s.held ? 1 : 0
      s.v = (s.v + (s.to - s.x) * 0.16) * 0.72
      s.x += s.v
      s.lift += (lift - s.lift) * 0.25
      const moving = Math.abs(s.v) > 0.05 || Math.abs(s.to - s.x) > 0.1 || Math.abs(lift - s.lift) > 0.01
      if (!moving) Object.assign(s, { x: s.to, v: 0 })
      draw()
      s.frame = moving ? requestAnimationFrame(step) : 0
    }
    s.frame = requestAnimationFrame(step)
  }
  const width = () => lens.current!.offsetWidth

  useEffect(() => {
    spring.current.to = index * width()
    run()
  })
  useEffect(() => {
    // 幅が変わったときは、動かさずに合わせる
    const fit = new ResizeObserver(() => {
      const s = spring.current
      if (grab.current) return
      s.to = (TABS.length > 1 && s.to > 0 ? 1 : 0) * width()
      if (!s.frame) { s.x = s.to; draw() }
    })
    fit.observe(lens.current!)
    return () => {
      fit.disconnect()
      cancelAnimationFrame(spring.current.frame)
      spring.current.frame = 0
    }
  }, [])

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (adding) return
    grab.current = { x: e.clientX, at: spring.current.to, moved: false }
    spring.current.held = true
    run()
  }
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current
    if (!g) return
    const by = e.clientX - g.x
    if (!g.moved && Math.abs(by) > DRAG_FROM) {
      g.moved = true
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    if (!g.moved) return
    spring.current.to = Math.min(width() + DRAG_FROM, Math.max(-DRAG_FROM, g.at + by))
    run()
  }
  const onUp = () => {
    const g = grab.current
    grab.current = null
    spring.current.held = false
    if (g?.moved) {
      const i = spring.current.to > width() / 2 ? 1 : 0
      spring.current.to = i * width()
      skipClick.current = true
      setTimeout(() => (skipClick.current = false), 50)
      if (i !== index) onSelect(TABS[i][0])
    }
    run()
  }
  return (
    <nav className="nav" aria-label="画面切替">
      <span ref={bar} className="glass bar" />
      <span ref={lens} className="glass lens" style={{ opacity: adding ? 0 : 1 }} />
      <div className="tabs" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        {TABS.map(([id, label, icon]) => (
          <button key={id} type="button" aria-current={!adding && id === active ? 'page' : undefined} onClick={() => skipClick.current || onSelect(id)}>
            <Icon name={icon} />{label}
          </button>
        ))}
      </div>
      <button type="button" className={adding ? 'plus on' : 'plus'} aria-label={adding ? '記録をやめる' : '記録'} onClick={onAdd}><Icon name="plus" /></button>
    </nav>
  )
}
