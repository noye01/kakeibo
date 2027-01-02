import { isActive } from './accounts'
import { isIsoDate } from './date'
import { isValidAmount } from './money'
import { fixText, type TextBox } from './payslipPhoto'
import type { Account, IsoDate } from './types'

/** PayPay で何から払ったか */
export type PayPaySource = 'balance' | 'card'

/** PayPay アプリの取引の詳細画面から読んだ内容。読めなかった項目は null か空文字にし、画面で入れてもらう */
export interface PayPayScreen {
  /** charge: 残高へのチャージ。支出に数えない */
  kind: 'payment' | 'charge'
  /** 取引番号。同じ画面を 2 回渡しても 1 件にするために使う */
  no: string
  date: IsoDate | null
  /** 取引の時刻 (epoch ms) */
  at: number | null
  amount: number | null
  merchant: string
  source: PayPaySource | null
}

/** 支払い方法の表記。残高とカードの両方がある、またはどちらもなければ null */
export const payPaySource = (text: string): PayPaySource | null => {
  const t = text.normalize('NFKC').replace(/\s+/g, '')
  const balance = /PayPay残高|PayPayマネー|残高払い|残高(?:で|から)/i.test(t)
  const card = /PayPayカード|PayPayクレジット|クレジット/i.test(t)
  return balance === card ? null : balance ? 'balance' : 'card'
}

const PAYPAY_NAME = /paypay|ペイペイ/i
/** 支払い元に当たる、登録済みの支払い方法。1 つに決まらなければ undefined */
export const payPayAccount = (source: PayPaySource | null, accounts: readonly Account[]): Account | undefined => {
  const kind = source === 'balance' ? 'emoney' : 'card'
  const found = source === null ? [] : accounts.filter((a) => isActive(a) && a.kind === kind && PAYPAY_NAME.test(a.name.normalize('NFKC')))
  return found.length === 1 ? found[0] : undefined
}

type Row = TextBox & { mid: number }
const DATE_TIME = /(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2})[時:](\d{1,2})/
// 桁区切りの「,」は「.」と読まれることがある
const YEN = /^[¥\\]?(\d{1,3}(?:[,.]\d{3})+|\d+)円?$/

const yen = (text: string): number | null => {
  const m = YEN.exec(text)
  const n = m ? Number(m[1]!.replace(/[,.]/g, '')) : NaN
  return isValidAmount(n) ? n : null
}

/** 支払いか、チャージの詳細画面でなければ null */
export const readPayPayScreen = (input: readonly TextBox[]): PayPayScreen | null => {
  const boxes: Row[] = input.map((b) => ({ ...b, text: fixText(b.text), mid: b.y + b.height / 2 })).filter((b) => b.text !== '')
  const all = boxes.map((b) => b.text).join('\n')
  if (/返金|返品|キャンセル|取り?消|送金|受け取り完了|支払い?(?:失敗|待ち)/.test(all)) return null
  const payment = /支払い?完了|支払い?合計/.test(all)
  if (!payment && !/チャージ(?:完了|金額|方法)/.test(all)) return null

  /** 見出しと同じ行の、右側の文字をつなげたもの */
  const beside = (label: RegExp): string => {
    const l = boxes.find((b) => label.test(b.text))
    if (!l) return ''
    const right = boxes.filter((b) => b !== l && b.x > l.x && Math.abs(b.mid - l.mid) < Math.max(b.height, l.height) * 0.6).sort((a, b) => a.x - b.x)
    return l.text.replace(label, '') + right.map((b) => b.text).join('')
  }

  const when = boxes.find((b) => DATE_TIME.test(b.text))
  const d = when && DATE_TIME.exec(when.text)
  const date = d ? `${d[1]}-${d[2]!.padStart(2, '0')}-${d[3]!.padStart(2, '0')}` : ''
  const valid = isIsoDate(date) && Number(d![4]) < 24 && Number(d![5]) < 60

  // 大きく出る額と合計の両方が読めて食い違うときは、どちらも使わない
  const tallest = (list: readonly Row[]) => [...list].sort((a, b) => b.height - a.height)[0]
  const big = yen(tallest(boxes.filter((b) => (!when || b.y > when.y) && yen(b.text) !== null && /[,.円¥]|^\d{1,3}$/.test(b.text)))?.text ?? '')
  const total = yen(beside(/^(?:支払い?合計|チャージ金額)/))
  const amount = big !== null && total !== null && big !== total ? null : (total ?? big)

  // 店名は日時の上に 2 行あり、大きいほうが店の名前。時計や電波の表示は数字で始まる
  const above = when ? boxes.filter((b) => b.y + b.height <= when.y + when.height / 2 && !/^[\d:.%+]+$|^\d?\d:\d\d|^\dG/.test(b.text)) : []
  const method = payPaySource(beside(/^支払い?方法/)) ?? payPaySource(all)
  return {
    kind: payment ? 'payment' : 'charge',
    no: /\d{15,}/.exec(beside(/^取引番号/))?.[0] ?? '',
    date: valid ? date : null,
    at: valid ? new Date(Number(d![1]), Number(d![2]) - 1, Number(d![3]), Number(d![4]), Number(d![5])).getTime() : null,
    amount,
    merchant: payment ? (tallest(above)?.text ?? '') : '',
    source: payment ? method : 'balance',
  }
}
