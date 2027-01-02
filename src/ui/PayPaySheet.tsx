import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { isActive } from '../domain/accounts'
import { formatDay, isIsoDate } from '../domain/date'
import { formatYen, readYen } from '../domain/money'
import { payPayAccount, readPayPayScreen, type PayPayScreen } from '../domain/paypay'
import { readPhoto } from '../ocr/client'
import { addPreparedMethods, useBundledFaces } from './bundledFaces'
import { missingMethods } from './faces'
import { Chips, Form, NumberField, TextField, yenText } from './fields'
import { useAccounts, useData, useVisibleCategories } from './hooks'
import { useMethods } from './method'
import { pixels } from './pixels'
import { repo } from './repo'
import { Sheet } from './Sheet'
import { act } from './toast'

const LONG_SIDE = 2400
/** まだ登録していない PayPay 残高を、記録と同時に追加する */
const NEW_BALANCE = 'new'

/** PayPay の取引の画面を端末の中で読み、確かめてから記録する。画像も読んだ文字も残さない */
export function PayPaySheet({ file, onClose }: { file: File; onClose: () => void }) {
  const [screen, setScreen] = useState<PayPayScreen | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const job = new AbortController()
    const read = async () => {
      const bitmap = await createImageBitmap(file)
      const image = pixels(bitmap, LONG_SIDE)
      bitmap.close()
      const { width: x, height: y } = image
      const boxes = await readPhoto(image, [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }, { x: 0, y }], job.signal)
      const s = readPayPayScreen(boxes)
      if (s) setScreen(s)
      else setError('PayPay の支払いかチャージの画面ではないようです。取引の詳細を開いた画面を選んでください。')
    }
    read().catch((e: unknown) => {
      if (job.signal.aborted) return
      console.error(e)
      setError('画像を読み取れませんでした。「記録」から手で入れてください。')
    })
    return () => job.abort()
  }, [file])

  return (
    <Sheet label="PayPay の画面から記録" onClose={onClose}>
      {(close) =>
        screen ? <Confirm screen={screen} close={close} /> : (
          <>
            <h2>PayPay の画面から記録</h2>
            <p className={error ? 'err' : 'm'} role="status">{error || 'この端末の中で読み取っています。'}</p>
          </>
        )
      }
    </Sheet>
  )
}

function Confirm({ screen, close }: { screen: PayPayScreen; close: () => void }) {
  const charge = screen.kind === 'charge'
  const { today } = useData()
  const accounts = useAccounts()
  const faces = useBundledFaces()
  const methods = useMethods()
  const categories = useVisibleCategories('expense')
  const [amountText, setAmountText] = useState(yenText(screen.amount))
  const [date, setDate] = useState(screen.date ?? today)
  const [merchant, setMerchant] = useState(screen.merchant)
  const [pickedMethod, setMethod] = useState<string>()
  const [pickedCategory, setCategory] = useState<string>()
  const [pickedMerge, setMerge] = useState<string>()

  const amount = readYen(amountText)
  const dateError = !isIsoDate(date) ? '日付を選んでください。' : date > today ? '今日より先の日付は選べません。' : null
  const record = amount && !dateError ? { ...screen, amount, date, merchant: merchant.trim(), at: date === screen.date ? screen.at : null } : null
  const found = useLiveQuery(() => (record ? repo.findPayPay(record) : undefined), [amount, date, record?.merchant])
  const guessed = useLiveQuery(() => repo.categoryFor(screen.merchant), [screen.merchant])

  const balances = methods.filter((a) => a.kind === 'emoney')
  const isNew = screen.source === 'balance' && !accounts.some((a) => isActive(a) && a.kind === 'emoney' && /paypay|ペイペイ/i.test(a.name.normalize('NFKC')))
  const method = pickedMethod ?? payPayAccount(screen.source, accounts)?.id ?? (isNew ? NEW_BALANCE : '')
  const choices = charge ? balances : [...methods, ...accounts.filter((a) => a.kind === 'bank' && isActive(a))]
  const same = found?.same ?? []
  const merge = pickedMerge ?? same[0]?.id ?? ''
  const merged = same.find((t) => t.id === merge)
  const category = [pickedCategory, merged?.categoryId, guessed].find((id) => categories.some((c) => c.id === id)) ?? categories[0]?.id ?? ''
  const error = !amount ? '金額を 1 円以上の整数で入れてください。'
    : dateError ?? (found?.known ? 'この取引は記録済みです。'
    : !method ? `${charge ? 'チャージ先' : '支払い方法'}を選んでください。`
    : found === undefined || guessed === undefined ? '' : null)

  const save = () => {
    close()
    void act(`${charge ? 'チャージ' : merchant.trim() || 'PayPay の支払い'} ${formatYen(amount!)} を${merged ? '記録済みの支払いにまとめました' : '記録しました'}`, async () => {
      let id = method
      if (id === NEW_BALANCE) {
        const prepared = missingMethods(faces, accounts).find((m) => m.kind === 'emoney')
        if (prepared) await addPreparedMethods(faces, prepared.id)
        id = prepared?.id ?? (await repo.saveAccount({ kind: 'emoney', name: 'PayPay 残高' }))
      }
      await repo.recordPayPay(record!, id, category, merged?.id ?? null)
    })
  }

  return (
    <Form title={charge ? 'PayPay のチャージを記録' : 'PayPay の支払いを記録'} error={error} action={merged ? 'まとめる' : '記録する'} onSave={save}>
      <NumberField label="金額 (円)" value={amountText} onChange={setAmountText} />
      {!charge && <TextField label="店名" value={merchant} onChange={setMerchant} max={60} />}
      <label className="lab">日付<input type="date" className="field pick" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <Chips
        label={charge ? 'チャージ先' : '支払い方法'} value={method} onPick={setMethod}
        options={[...(isNew ? [[NEW_BALANCE, 'PayPay 残高 (追加する)'] as const] : []), ...choices.map((a) => [a.id, a.name] as const)]}
      />
      {charge ? <p className="m">チャージ元から移した額として記録します。支出には数えません。</p>
        : <Chips label="費目" options={categories.map((c) => [c.id, c.name] as const)} value={category} onPick={setCategory} />}
      {same.length > 0 && !found?.known && (
        <Chips
          label="同じ日に、同じ金額の記録があります" value={merge} onPick={setMerge}
          options={[...same.map((t) => [t.id, `${t.memo || `${formatDay(t.date, today)}の記録`} にまとめる`] as const), ['', '別の支払い'] as const]}
        />
      )}
    </Form>
  )
}
