import { useEffect, useState } from 'react'
import { today } from './domain/date'
import { startNoticeIngestion } from './native'
import { HistoryScreen } from './ui/HistoryScreen'
import { useInbox } from './ui/hooks'
import { InboxPanel } from './ui/InboxPanel'
import { ReportScreen } from './ui/ReportScreen'
import { repo } from './ui/repo'
import { SettingsScreen } from './ui/SettingsScreen'
import { TxForm } from './ui/TxForm'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)

const TABS = [
  { id: 'input', label: '入力', icon: icon('M12 5v14M5 12h14') },
  { id: 'history', label: '履歴', icon: icon('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01') },
  { id: 'report', label: 'レポート', icon: icon('M4 20V10M10 20V4M16 20v-7M22 20H2') },
  { id: 'settings', label: '設定', icon: icon('M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4') },
] as const
type TabId = (typeof TABS)[number]['id']

export default function App() {
  const [tab, setTab] = useState<TabId>('input')

  useEffect(() => {
    repo.applyRecurring(today()).catch(console.error)
    return startNoticeIngestion(repo)
  }, [])

  const inbox = useInbox()
  const todo = inbox.unconfirmed.length + inbox.pending.length

  return (
    <div className="app">
      <main>
        {tab === 'input' && (
          <section>
            <InboxPanel {...inbox} />
            <h2 className="screen-title">記録する</h2>
            <TxForm />
          </section>
        )}
        {tab === 'history' && <HistoryScreen />}
        {tab === 'report' && <ReportScreen />}
        {tab === 'settings' && <SettingsScreen />}
      </main>
      <nav className="tabbar" aria-label="画面切替">
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            {t.icon}
            {t.label}
            {t.id === 'input' && todo > 0 && <span className="badge" aria-label={`確認待ち ${todo} 件`}>{todo}</span>}
          </button>
        ))}
      </nav>
    </div>
  )
}
