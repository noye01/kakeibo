import { useEffect, useState } from 'react'
import { startNoticeIngestion } from './native'
import { sharing, startSync } from './sync/client'
import { AccountsScreen } from './ui/AccountsScreen'
import { HomeScreen } from './ui/HomeScreen'
import { HistoryScreen } from './ui/HistoryScreen'
import { useInbox } from './ui/hooks'
import { InboxPanel } from './ui/InboxPanel'
import { PairCard } from './ui/PairCard'
import { PushPrompt } from './ui/PushRow'
import { ReportScreen } from './ui/ReportScreen'
import { repo } from './ui/repo'
import { SettingsScreen } from './ui/SettingsScreen'
import { SyncBar } from './ui/SyncBar'
import { TxForm } from './ui/TxForm'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)

const TABS = [
  { id: 'home', label: 'ホーム', icon: icon('M4 11l8-7 8 7v9h-5v-6H9v6H4z') },
  { id: 'history', label: '履歴', icon: icon('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01') },
  { id: 'input', label: '入力', icon: icon('M12 5v14M5 12h14') },
  { id: 'accounts', label: '口座', icon: icon('M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18') },
  { id: 'report', label: 'レポート', icon: icon('M4 20V10M10 20V4M16 20v-7M22 20H2') },
] as const
type TabId = (typeof TABS)[number]['id']
/** 設定は下部のタブに置かず、ホームから開く */
type ScreenId = TabId | 'settings'

export default function App() {
  const [tab, setTab] = useState<ScreenId>('home')
  /** 詳細を表示しているカード */
  const [cardId, setCardId] = useState<string | null>(null)

  useEffect(() => {
    const stops = [startSync(), startNoticeIngestion(repo)]
    return () => stops.forEach((stop) => stop())
  }, [])

  const inbox = useInbox()
  const todo = inbox.unconfirmed.length + inbox.pending.length

  const open = (screen: ScreenId, card: string | null = null) => {
    setTab(screen)
    setCardId(card)
    window.scrollTo(0, 0)
  }

  return (
    <div className="app">
      <main>
        {sharing && <SyncBar />}
        {sharing && <PairCard />}
        {sharing && <PushPrompt />}
        {tab === 'home' && (
          <HomeScreen
            todo={todo}
            onOpenInbox={() => open('input')}
            onOpenSettings={() => open('settings')}
            onOpenAccounts={() => open('accounts')}
            onOpenCard={(id) => open('accounts', id)}
            onOpenHistory={() => open('history')}
          />
        )}
        {tab === 'input' && (
          <section>
            <InboxPanel {...inbox} />
            <h2 className="screen-title">記録する</h2>
            <TxForm />
          </section>
        )}
        {tab === 'history' && <HistoryScreen />}
        {tab === 'report' && <ReportScreen />}
        {tab === 'accounts' && <AccountsScreen cardId={cardId} onOpenCard={(id) => open('accounts', id)} />}
        {tab === 'settings' && <SettingsScreen onBack={() => open('home')} />}
      </main>
      <nav className="tabbar" aria-label="画面切替">
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-current={tab === t.id ? 'page' : undefined} className={t.id === 'input' ? 'input-tab' : undefined} onClick={() => open(t.id)}>
            {t.icon}
            {t.label}
            {t.id === 'input' && todo > 0 && <span className="badge" aria-label={`確認待ち ${todo} 件`}>{todo}</span>}
          </button>
        ))}
      </nav>
    </div>
  )
}
