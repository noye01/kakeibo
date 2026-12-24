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
    .replace(/[,，\s¥￥]/g, '')
  if (!/^\d+$/.test(normalized)) return null
  const n = Number(normalized)
  return isValidAmount(n) ? n : null
}
