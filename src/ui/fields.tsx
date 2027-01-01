import { useId, useRef, useState, type ReactNode } from 'react'
import { formatYen, readYen } from '../domain/money'

export function TextField({ label, value, onChange, max = 20 }: { label: string; value: string; onChange: (v: string) => void; max?: number }) {
  return (
    <label className="lab">
      {label}
      <input type="text" className="field name" maxLength={max} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/** 数字の入力欄。離れたときに桁区切りを付ける */
export function NumberField({ label, value, onChange, decimal }: { label: string; value: string; onChange: (v: string) => void; decimal?: boolean }) {
  const group = () => {
    const n = readYen(value, true)
    if (!decimal && n !== null) onChange(n.toLocaleString('ja-JP'))
  }
  return (
    <label className="lab">
      {label}
      <input className="field n" inputMode={decimal ? 'decimal' : 'numeric'} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} onBlur={group} />
    </label>
  )
}

export const yenText = (n: number | null | undefined): string => (n == null ? '' : n.toLocaleString('ja-JP'))

interface ChipsProps<T extends string | number> {
  label: string
  options: ReadonlyArray<readonly [T, ReactNode]>
  value: T | readonly T[] | null
  onPick: (v: T) => void
}

/** 押して選ぶ一覧。value に配列を渡すと、複数を選べる */
export function Chips<T extends string | number>({ label, options, value, onPick }: ChipsProps<T>) {
  const on = (v: T) => (Array.isArray(value) ? value.includes(v) : v === value)
  return (
    <>
      <div className="lab" aria-hidden="true">{label}</div>
      <div className="chips" role="group" aria-label={label}>
        {options.map(([v, text]) => <button key={v} type="button" aria-pressed={on(v)} onClick={() => onPick(v)}>{text}</button>)}
      </div>
    </>
  )
}

export function Select({ label, value, onChange, children }: { label: string; value: string | number; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="lab">
      {label}
      <select className="field pick" value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  )
}

interface SliderProps {
  label: string
  value: number
  max: number
  step: number
  onChange: (v: number) => void
}

/** 金額のつまみ。細かい調整は − と + で行う */
export function Slider({ label, value, max, step, onChange }: SliderProps) {
  const id = useId()
  const top = Math.ceil(max / step) * step
  const set = (v: number) => onChange(Math.min(max, Math.max(0, v)))
  return (
    <div className="sl">
      <label htmlFor={id}><span>{label}</span><b className="n">{formatYen(value)}</b></label>
      <div className="step">
        <button type="button" aria-label={`${label}を ${formatYen(step)} 減らす`} disabled={value <= 0} onClick={() => set(Math.ceil(value / step) * step - step)}>−</button>
        <input
          id={id} type="range" min={0} max={top} step={step} value={value} aria-valuetext={formatYen(value)}
          style={{ '--p': `${top ? (value / top) * 100 : 0}%` }} onChange={(e) => set(Number(e.target.value))}
        />
        <button type="button" aria-label={`${label}を ${formatYen(step)} 増やす`} disabled={value >= max} onClick={() => set(Math.floor(value / step) * step + step)}>+</button>
      </div>
    </div>
  )
}

interface FormProps {
  /** 画面の見出しで足りるときは省く */
  title?: string
  /** 保存できない理由。保存できるときは null */
  error: string | null
  action: string
  onSave: () => void
  children: ReactNode
  /** 保存の下に置く操作 */
  more?: ReactNode
}

/** 入力が正しいときだけ保存できる。理由は欄の下に出す */
export function Form({ title, error, action, onSave, children, more }: FormProps) {
  const [touched, setTouched] = useState(false)
  /** 閉じる動きの間に、もう一度押されても保存しない */
  const saved = useRef(false)
  return (
    <form
      noValidate
      onChange={() => setTouched(true)}
      onSubmit={(e) => {
        e.preventDefault()
        if (error !== null || saved.current) return
        saved.current = true
        onSave()
      }}
    >
      {title && <h2>{title}</h2>}
      {children}
      <p className={touched ? 'err' : 'err quiet'} role="status">{error}</p>
      <button type="submit" className="go" disabled={error !== null}>{action}</button>
      {more}
    </form>
  )
}
