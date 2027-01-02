interface Part {
  ratio: number
  className?: string
}

/** 割合の横棒。mark は目安の位置 (0〜1) */
export function Meter({ label, parts, mark }: { label: string; parts: Part[]; mark?: number }) {
  const total = Math.min(1, parts.reduce((sum, p) => sum + Math.max(0, p.ratio), 0))
  return (
    <div className="meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(total * 100)}>
      <div className="meter-track">
        {parts.map((p, i) => <span key={i} className={p.className} style={{ width: `${Math.max(0, p.ratio) * 100}%` }} />)}
      </div>
      {mark !== undefined && <span className="meter-mark" style={{ left: `${mark * 100}%` }} />}
    </div>
  )
}
