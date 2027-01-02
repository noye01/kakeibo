export function ScreenHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="screen-head">
      <button type="button" className="icon-button" onClick={onBack} aria-label="戻る">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <h2>{title}</h2>
    </div>
  )
}
