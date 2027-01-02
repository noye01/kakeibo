import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Account, Transaction } from './domain/types'
import { startNoticeIngestion, takeSharedImage } from './native'
import { sharing, startSync } from './sync/client'
import { useBack } from './ui/back'
import { CardScreen } from './ui/CardScreen'
import { HistoryScreen } from './ui/HistoryScreen'
import { HomeScreen } from './ui/HomeScreen'
import { DataProvider, useAccounts, useData } from './ui/hooks'
import { InboxPanel } from './ui/InboxPanel'
import { MethodSheet } from './ui/MethodSheet'
import { MoneyScreen, type MoneyTab } from './ui/MoneyScreen'
import { NavBar } from './ui/NavBar'
import { PairCard } from './ui/PairCard'
import { PayPaySheet } from './ui/PayPaySheet'
import { PayslipScreen } from './ui/PayslipScreen'
import { PushPrompt } from './ui/PushRow'
import { RecordScreen } from './ui/RecordScreen'
import { ReportScreen } from './ui/ReportScreen'
import { repo } from './ui/repo'
import { ScreenHead } from './ui/ScreenHead'
import { SettingsScreen } from './ui/SettingsScreen'
import { SyncBar } from './ui/SyncBar'
import { Toast } from './ui/toast'
import { TxSheet } from './ui/TxSheet'

/** home と money は下のバーから、ほかはその中から開く */
type Screen =
  | { id: 'home' | 'money' | 'record' | 'history' | 'settings' | 'inbox' }
  | { id: 'payslip'; start: 'list' | 'new' }
  | { id: 'report'; month: string }
  | { id: 'card'; accountId: string }

export default function App() {
  useEffect(() => {
    const stops = [startSync(), startNoticeIngestion(repo)]
    return () => stops.forEach((stop) => stop())
  }, [])
  return (
    <>
      <div className="app"><DataProvider><Screens /></DataProvider></div>
      <Toast />
    </>
  )
}

function Screens() {
  const [screen, setScreen] = useState<Screen>({ id: 'home' })
  const [base, setBase] = useState<'home' | 'money'>('home')
  const [moneyTab, setMoneyTab] = useState<MoneyTab>('asset')
  const [method, setMethod] = useState<string | null>(null)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const { inbox } = useData()

  /** PayPay の画面の画像。続けて渡されたら、新しいほうを読み直す */
  const [shot, setShot] = useState<{ file: File; key: number } | null>(null)
  const openShot = (file: File) => setShot((s) => ({ file, key: (s?.key ?? 0) + 1 }))
  useEffect(() => {
    const take = () => {
      const file = takeSharedImage()
      if (file) openShot(file)
    }
    take()
    window.addEventListener('kakeibo:share', take)
    return () => window.removeEventListener('kakeibo:share', take)
  }, [])

  // ホームとお金は、戻ったときに前の位置から見られるようにする
  const scroll = useRef({ home: 0, money: 0 })
  const open = (next: Screen) => {
    if (screen.id === 'home' || screen.id === 'money') scroll.current[screen.id] = window.scrollY
    if (next.id === 'home' || next.id === 'money') setBase(next.id)
    setScreen(next)
  }
  useLayoutEffect(() => {
    window.scrollTo(0, screen.id === 'home' || screen.id === 'money' ? scroll.current[screen.id] : 0)
  }, [screen.id])
  const back = () => open({ id: base })
  const home = () => { scroll.current.home = 0; open({ id: 'home' }) }
  // 「お金」からの「戻る」はホームへ、その中の画面からは元の画面へ
  useBack(screen.id !== 'home', () => (screen.id === 'money' ? home() : back()))

  const openMoney = (tab: MoneyTab) => {
    scroll.current.money = 0
    setMoneyTab(tab)
    open({ id: 'money' })
  }
  return (
    <>
      <main>
        {sharing && <SyncBar />}
        {sharing && <PairCard />}
        {sharing && <PushPrompt />}
        <HomeScreen
          visible={screen.id === 'home'}
          onOpenInbox={() => open({ id: 'inbox' })}
          onOpenSettings={() => open({ id: 'settings' })}
          onOpenHistory={() => open({ id: 'history' })}
          onOpenReport={(month) => open({ id: 'report', month })}
          onOpenMoney={openMoney}
          onOpenMethod={(a) => setMethod(a.id)}
          onEdit={setEditing}
        />
        <MoneyScreen visible={screen.id === 'money'} tab={moneyTab} onTab={setMoneyTab} onOpenPayslips={() => open({ id: 'payslip', start: 'list' })} onOpenMethod={(a: Account) => setMethod(a.id)} />
        {screen.id === 'record' && <RecordScreen onDone={home} onShot={openShot} onPayslip={() => open({ id: 'payslip', start: 'new' })} />}
        {screen.id === 'payslip' && <PayslipScreen start={screen.start} onBack={back} />}
        {screen.id === 'history' && <HistoryScreen onBack={back} onEdit={setEditing} />}
        {screen.id === 'report' && <ReportScreen initial={screen.month} onBack={back} />}
        {screen.id === 'settings' && <SettingsScreen onBack={back} />}
        {screen.id === 'inbox' && (
          <section>
            <ScreenHead title="自動記録の確認" onBack={back} />
            {inbox.pending.length + inbox.unconfirmed.length + inbox.merged.length === 0 && <p className="empty">確認が要るものはありません</p>}
            <InboxPanel {...inbox} />
          </section>
        )}
        {screen.id === 'card' && <Card id={screen.accountId} onBack={back} />}
      </main>
      <NavBar active={base} adding={screen.id === 'record'} onSelect={(id) => open({ id })} onAdd={() => (screen.id === 'record' ? back() : open({ id: 'record' }))} />
      {method && <MethodSheet key={method} id={method} onClose={() => setMethod(null)} onOpenCard={(accountId) => open({ id: 'card', accountId })} />}
      {shot && <PayPaySheet key={shot.key} file={shot.file} onClose={() => setShot(null)} />}
      {editing && <TxSheet key={editing.id} tx={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Card({ id, onBack }: { id: string; onBack: () => void }) {
  const account = useAccounts().find((a) => a.id === id)
  return account ? <CardScreen account={account} onBack={onBack} /> : null
}
