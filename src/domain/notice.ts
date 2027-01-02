import { toIsoDate } from './date'
import { isValidAmount } from './money'
import { payPaySource, type PayPaySource } from './paypay'
import type { InboxSource, IsoDate } from './types'

/** Android 側が保存した通知の原文 */
export interface RawNotice {
  /** ネイティブ側の行 ID。処理済みの通知に使う */
  id: string
  packageName: string
  title: string
  text: string
  /** 通知の時刻 (epoch ms) */
  postedAt: number
}

export interface ParsedNotice {
  source: InboxSource
  sourceKey: string
  date: IsoDate
  /** 読み取れなかった場合は null (確認待ちにする) */
  amount: number | null
  merchant: string
  /** 通知に書かれたカード名。なければ空文字 */
  cardName: string
  /** PayPay の通知に書かれた支払い元。なければ null */
  paySource: PayPaySource | null
  rawText: string
}

const SOURCE_BY_PACKAGE: Record<string, InboxSource> = {
  'jp.ne.paypay.android.app': 'paypay-notice',
  'com.smbc_card.vpass': 'smbc-vpass-notice',
  'jp.co.smbc.direct': 'smbc-bank-notice',
}

/** デビットの利用は Vpass の通知の対象外で、メールだけが必ず届く。Android 側の DebitMail.kt が、このメールの通知だけを保存する */
const OUTLOOK = 'com.microsoft.office.outlook'
const DEBIT_MAIL_SENDER = 'smbc-debit@smbc-card.com'

/** おサイフケータイ アプリ。モバイル Suica の入出場と支払いを通知する */
const OSAIFU = 'com.felicanetworks.mfm.main'

/** モバイル Suica の通知。「支払いなし 残高:1,000円」(入場など) か「-200円 残高:800円」の形で届く */
export interface SuicaNotice {
  sourceKey: string
  date: IsoDate
  postedAt: number
  /** 支払った額。支払いがなければ 0 */
  spent: number
  /** 改札の入場のように、支払いがないことを示す通知 */
  noPayment: boolean
  balance: number
}

export const parseSuicaNotice = (n: RawNotice): SuicaNotice | null => {
  if (n.packageName !== OSAIFU) return null
  const text = `${n.title}\n${n.text}`.normalize('NFKC')
  if (!/モバイル\s*Suica/i.test(text)) return null
  const balance = /残高\s*:\s*[¥¥]?([\d,]+)/.exec(text)?.[1]
  if (!balance) return null
  const spent = /[-−‐]\s*[¥¥]?([\d,]+)\s*円/.exec(text)?.[1]
  return {
    sourceKey: `${n.postedAt}|${spent ?? ''}|${balance}`,
    date: toIsoDate(new Date(n.postedAt)),
    postedAt: n.postedAt,
    spent: toAmount(spent) ?? 0,
    noPayment: text.includes('支払いなし'),
    balance: Number(balance.replaceAll(',', '')),
  }
}

/** 支払いが成立していない、または支出ではない通知 */
const NOT_SPENDING =
  /できません|できなかった|できず|失敗|承認され(?:ず|ません)|キャンセル|取り?消|返金|返品|チャージ|送金|送りました|受け取|入金|出金|引き落とし|請求金?額|お支払い金額(?:の|が)?確定/
/** 広告・案内 */
const PROMOTION = /キャンペーン|クーポン|抽選|当たる|当選|最大|プレゼント|還元|限定|おトク|お得/
/** 支払いが成立したことを示す文言 */
const PAYMENT = /取引が完了|支払い?を?(?:受け?付け?|うけつけ)ました|(?:お?支払い?|決済)(?:が|を)?(?:完了|しました)|ご利用(?:が|の?お知らせ|日時?|先|金額)|利用(?:取引|日時?|先|金額)|買物/

const LABEL_END = '[^\\S\\n]*[::][^\\S\\n]*'
const AMOUNT_LABEL = new RegExp(`(?:ご?利用金額|お?支払い?金額|決済金額|金額)${LABEL_END}[¥¥]?\\s*([\\d,]+)\\s*円?`)
const MERCHANT_LABEL = new RegExp(`(?:ご?利用先(?:店名)?|ご?利用店(?:舗)?名?|店舗名|加盟店名?|お?支払い?先)${LABEL_END}(.+)`)
const TRANSACTION_NO = new RegExp(`(?:取引|決済)番号${LABEL_END}([0-9A-Za-z-]+)`)
const CARD_LABEL = new RegExp(`ご?利用カード${LABEL_END}(.+)`)
const DATE_LABEL = new RegExp(`(?:ご?利用日時?|日時)${LABEL_END}(\\d{4})[/年.-](\\d{1,2})[/月.-](\\d{1,2})`)
/** 「○○で1,234円」「○○に1,234円」のように、店名と金額が文中に続く形 */
const INLINE = /(?:^|[\n。、])\s*([^\n。、]{1,40}?)\s*(?:で|に|にて)\s*[¥¥]?([\d,]+)\s*円/

const toAmount = (s: string | undefined): number | null => {
  if (!s) return null
  const n = Number(s.replaceAll(',', ''))
  return isValidAmount(n) ? n : null
}

/** 本文中の金額が 1 種類だけのときに限り採用する */
const soleAmount = (text: string): number | null => {
  const found = new Set([...text.matchAll(/[¥¥]\s*([\d,]+)|([\d,]+)\s*円/g)].map((m) => toAmount(m[1] ?? m[2])))
  found.delete(null)
  return found.size === 1 ? [...found][0]! : null
}

const parseDate = (text: string, postedAt: number): IsoDate => {
  const m = DATE_LABEL.exec(text)
  const posted = toIsoDate(new Date(postedAt))
  if (!m) return posted
  const date = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`
  return Number.isNaN(Date.parse(date)) ? posted : date
}

/** 「◇項目：値」を並べたデビットの利用のメール。通知では途中で切れることがある */
const parseDebitMail = (n: RawNotice): ParsedNotice | null => {
  if (n.title.trim().toLowerCase() !== DEBIT_MAIL_SENDER) return null
  // 注意書きには、支払いの判定を誤らせる語が含まれうる
  const [head = '', ...fields] = n.text.normalize('NFKC').split('※')[0]!.split('◇')
  const items = new Map(fields.map((f) => {
    const [label = '', ...value] = f.split(':')
    return [label.trim(), value.join(':').replace(/\s+/g, ' ').trim()] as const
  }))
  const used = items.get('利用日')
  if (!used || NOT_SPENDING.test(head)) return null
  const merchant = items.get('利用先') ?? ''
  const date = parseDate(`利用日:${used}`, n.postedAt)
  // 後ろの項目は切れることがあるため、利用日時だけで同じ支払いかを決める
  const time = /\d{1,2}:\d{2}:\d{2}/.exec(used)?.[0]
  return {
    source: 'smbc-debit-mail',
    sourceKey: `${date} ${time ?? n.postedAt}`,
    date,
    amount: toAmount(/^[¥¥]?\s*([\d,]+)\s*円/.exec(items.get('利用金額') ?? '')?.[1]),
    merchant,
    cardName: /olive/i.test(head) ? 'Olive/デビット' : '三井住友/デビット',
    paySource: null,
    rawText: n.text.trim(),
  }
}

/**
 * 決済通知を解析する。支払いの通知でなければ null。
 * 支払いらしいが金額を特定できないものは amount を null にして返し、呼び出し側で確認待ちにする。
 */
export const parseNotice = (n: RawNotice): ParsedNotice | null => {
  if (n.packageName === OUTLOOK) return parseDebitMail(n)
  const source = SOURCE_BY_PACKAGE[n.packageName]
  if (!source) return null
  const text = `${n.title}\n${n.text}`.normalize('NFKC').replace(/\r\n?/g, '\n')
    // Vpass は「◇項目:値」を 1 行に並べることがある
    .replace(/\s*◇\s*/g, '\n')
  // 店名に「チャージ」などが含まれても除外しないよう、判定の前に店名を除く
  const label = MERCHANT_LABEL.exec(text)
  const body = label ? text.replace(label[0], '') : text
  if (NOT_SPENDING.test(body)) return null
  if (!PAYMENT.test(body)) return null
  const labelled = toAmount(AMOUNT_LABEL.exec(body)?.[1])
  // 金額の項目がなく広告の文言があるときは、割引額などを支払額と取り違えないよう確認待ちにする
  const ambiguous = labelled === null && PROMOTION.test(body)
  const inline = labelled === null && !label ? INLINE.exec(n.text.normalize('NFKC')) : null
  const amount = labelled ?? (ambiguous ? null : soleAmount(body))
  const merchant = (label?.[1] ?? inline?.[1] ?? '').trim()
  const no = TRANSACTION_NO.exec(text)?.[1]
  return {
    source,
    sourceKey: no ?? `${n.postedAt}|${amount ?? ''}|${merchant}`,
    date: parseDate(text, n.postedAt),
    amount,
    merchant,
    cardName: CARD_LABEL.exec(text)?.[1]?.trim() ?? '',
    paySource: source === 'paypay-notice' ? payPaySource(body) : null,
    rawText: `${n.title}\n${n.text}`.trim(),
  }
}
