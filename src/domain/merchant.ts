import { v5 as uuidv5 } from 'uuid'
import type { InboxItem, InboxSource, IsoDate } from './types'

// 端末間で ID を一致させるための固定値。変更すると既存の記録と重複する
const NAMESPACE = '6f0c1c5e-6a0b-4d0e-9a53-3b7f5a1f2c84'

export const inboxId = (source: InboxSource, sourceKey: string) => uuidv5(`inbox|${source}|${sourceKey}`, NAMESPACE)
export const inboxTransactionId = (id: string) => uuidv5(`tx|${id}`, NAMESPACE)
export const balanceId = (accountId: string, date: IsoDate) => uuidv5(`balance|${accountId}|${date}`, NAMESPACE)
export const budgetId = (fromMonth: string) => uuidv5(`budget|${fromMonth}`, NAMESPACE)
export const transferId = (itemId: string) => uuidv5(`transfer|${itemId}`, NAMESPACE)
export const merchantRuleId = (merchantKey: string) => uuidv5(`merchant|${merchantKey}`, NAMESPACE)

/** カード会社が店名の代わりに返す名称 (iD のデビット払いは「iDデビット」) と、Suica の記録に付ける名称。別々の店が同じ名前になるため、学習にも推定にも使わない */
const GENERIC = /^(?:(?:VISA|MASTERCARD|マスターカード)加盟店|IDデビット|SUICAの(?:運賃|支払い))$/

/** 店名の表記ゆれと支店名を除いた照合用のキー。店を特定できない場合は空文字 */
export const merchantKeyOf = (merchant: string): string => {
  const key = merchant
    .normalize('NFKC')
    .toUpperCase()
    .trim()
    .replace(/(\S)\s+\S+(?:支店|営業所|店)$/, '$1')
    .replace(/[\s\-‐-―−・.,'’]/g, '')
  return GENERIC.test(key) ? '' : key
}

/** 学習済みの対応がない店の初期推定。照合は merchantKeyOf の結果に対して行う */
const GUESSES: ReadonlyArray<[RegExp, string]> = [
  [/ドラッグ|薬局|クリニック|病院|医院|歯科|マツモトキヨシ|ウエルシア|スギ薬|ツルハ|サンドラッグ/, 'cat-medical'],
  [/電力|ガス$|東京ガス|大阪ガス|水道/, 'cat-utility'],
  [/ドコモ|ソフトバンク|KDDI|楽天モバイル|AHAMO|POVO|LINEMO/, 'cat-telecom'],
  [/鉄道|JR東|JR西|JR東海|メトロ|バス$|タクシー|駐車|パーキング|ENEOS|出光|コスモ石油|SUICA|PASMO|ETC/, 'cat-transport'],
  [/ダイソー|セリア|キャンドゥ|ニトリ|無印良品|カインズ|コーナン|ホームセンター/, 'cat-daily'],
  [/シネマ|映画|カラオケ|書店|ブックス|STEAM|NETFLIX|SPOTIFY|任天堂/, 'cat-leisure'],
  [
    /セブンイレブン|ファミリーマート|ローソン|ミニストップ|スーパー|イオン|マルエツ|ライフ|西友|オーケー|業務|食堂|レストラン|カフェ|珈琲|コーヒー|スターバックス|ドトール|マクドナルド|モスバーガー|吉野家|すき家|松屋|サイゼリヤ|ガスト|寿司|スシロー|くら寿司|ラーメン|うどん|そば|弁当|ベーカリー|パン/,
    'cat-food',
  ],
]

export const FALLBACK_CATEGORY = 'cat-other-ex'

export const guessCategory = (merchantKey: string): string =>
  GUESSES.find(([re]) => re.test(merchantKey))?.[1] ?? FALLBACK_CATEGORY

/** カードを使う PayPay 払いは、カード側の通知では店名が「PAYPAY」になるため、店名不明として扱う */
const payeeKey = (merchant: string) => {
  const key = merchantKeyOf(merchant)
  return key.startsWith('PAYPAY') ? '' : key
}

const DAY = 86_400_000
export const daysBetween = (a: IsoDate, b: IsoDate) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY

export const MERGE_WINDOW_DAYS = 3

/**
 * 別の経路で届いた同じ支払いの候補。金額が同じで日付の差が 3 日以内のもの。
 * 店名がどちらも分かっていて異なる場合は、別の支払いとみなす。
 */
export const findSamePayment = (
  item: Pick<InboxItem, 'source' | 'amount' | 'date' | 'merchant'>,
  accepted: readonly InboxItem[],
): InboxItem[] => {
  const key = payeeKey(item.merchant)
  // その経路の記録が既に統合されている支払いには、もう 1 件を重ねない
  const taken = new Set(accepted.filter((a) => a.source === item.source && a.mergedInto).map((a) => a.mergedInto))
  return accepted.filter((a) => {
    // Suica の残高からの支払いは、カードや PayPay の通知には出ない
    if (a.source === 'suica-notice') return false
    if (a.status !== 'accepted' || a.source === item.source || a.amount !== item.amount || taken.has(a.id)) return false
    if (daysBetween(a.date, item.date) > MERGE_WINDOW_DAYS) return false
    const other = payeeKey(a.merchant)
    return !key || !other || key.includes(other) || other.includes(key)
  })
}
