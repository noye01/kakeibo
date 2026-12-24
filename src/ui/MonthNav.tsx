import { addMonths, formatYearMonth } from '../domain/date'
import type { YearMonth } from '../domain/types'

export function MonthNav({ month, onChange }: { month: YearMonth; onChange: (m: YearMonth) => void }) {
  return (
    <div className="month-nav">
      <button type="button" aria-label="前月" onClick={() => onChange(addMonths(month, -1))}>‹</button>
      <h2>{formatYearMonth(month)}</h2>
      <button type="button" aria-label="翌月" onClick={() => onChange(addMonths(month, 1))}>›</button>
    </div>
  )
}
