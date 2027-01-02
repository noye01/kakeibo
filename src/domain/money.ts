const yen = new Intl.NumberFormat('ja-JP')

export const formatYen = (amount: number): string => `¥${yen.format(amount)}`

export const formatSignedYen = (amount: number): string =>
  amount < 0 ? `-${formatYen(-amount)}` : `+${formatYen(amount)}`

/** 正の整数 (円) のみ有効 */
export const isValidAmount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n > 0

/** 入力文字列 (全角・カンマ可) を円の整数へ。不正なら null */
export const parseAmount = (input: string): number | null => {
  const normalized = input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，\s¥￥円]/g, '')
  if (!/^\d+$/.test(normalized)) return null
  const n = Number(normalized)
  return isValidAmount(n) ? n : null
}

/** 負の額は先頭に - を付ける */
export const formatAmount = (amount: number): string => (amount < 0 ? `-${formatYen(-amount)}` : formatYen(amount))

/** 画面から入力できる金額の上限 (円) */
export const MAX_YEN = 9_999_999_999

/** 入力欄の金額を読む。全角、円記号、桁区切りを受け付ける。0 も有効。読めなければ null */
export const readYen = (input: string, signed = false): number | null => {
  const text = input.normalize('NFKC').replace(/[¥\\円\s]/g, '').replace(/^[−▲△]/, '-')
  const m = /^(-?)(\d+|\d{1,3}(?:,\d{3})+)$/.exec(text)
  if (!m || (m[1] && !signed)) return null
  const n = Number(m[2].replaceAll(',', ''))
  return n <= MAX_YEN ? (m[1] && n ? -n : n) : null
}
