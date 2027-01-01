import { useGlass } from './glass'

interface Props<T extends string> {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (v: T) => void
  /** 幅いっぱいに広げる */
  wide?: boolean
}

/** ガラスのつまみが動く切り替え */
export function Segmented<T extends string>({ label, value, options, onChange, wide }: Props<T>) {
  const glass = useGlass({ bezel: 10, power: 26 })
  const index = Math.max(0, options.findIndex(([v]) => v === value))
  return (
    <div className={wide ? 'seg wide' : 'seg'} role="group" aria-label={label} style={{ '--n': options.length }}>
      <span ref={glass} className="glass" style={{ translate: `${index * 100}% 0` }} />
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}
