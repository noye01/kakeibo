export type TxType = 'income' | 'expense'

/** 日付は端末ローカルの暦日 (YYYY-MM-DD) */
export type IsoDate = string
/** 月は YYYY-MM */
export type YearMonth = string

export interface Transaction {
  id: string
  date: IsoDate
  type: TxType
  /** 円単位の正の整数 */
  amount: number
  categoryId: string
  memo: string
  createdAt: number
  updatedAt: number
  /** 論理削除時刻。未削除は null */
  deletedAt: number | null
  /** カテゴリが推定のままで、ユーザーがまだ確認していない */
  unconfirmed?: boolean
  /** 入力した人。共有していない端末の記録と、定期取引には付かない */
  createdBy?: string
}

export interface Category {
  id: string
  name: string
  type: TxType
  sortOrder: number
  hidden: boolean
  updatedAt: number
  deletedAt: number | null
}

export interface RecurringRule {
  id: string
  /** 1〜28。月末ずれを避けるため 28 まで */
  dayOfMonth: number
  type: TxType
  amount: number
  categoryId: string
  memo: string
  active: boolean
  /** 最後に取引を生成した月 (YYYY-MM)。未生成は null */
  lastGenerated: YearMonth | null
  updatedAt: number
  deletedAt: number | null
}

/** 取り込み元。通知はアプリごとに分ける (同じ支払いが複数の経路で届くため) */
export type InboxSource = 'paypay-notice' | 'smbc-vpass-notice' | 'smbc-bank-notice'

/** pending: 確認待ち / accepted: 取引として登録済み / ignored: 登録しない / merged: 別の経路の記録に統合 */
export type InboxStatus = 'pending' | 'accepted' | 'ignored' | 'merged'

/** 自動で取り込んだ支払いの記録。再取り込みで復活しないよう、処理後も削除しない */
export interface InboxItem {
  /** source と sourceKey から決定的に作る */
  id: string
  source: InboxSource
  sourceKey: string
  date: IsoDate
  /** 読み取れなかった場合は null */
  amount: number | null
  type: TxType
  /** 店名。通知に無ければ空文字 */
  merchant: string
  suggestedCategoryId: string
  status: InboxStatus
  /** merged のとき、統合先の InboxItem */
  mergedInto: string | null
  /** accepted のとき、登録した取引 */
  transactionId: string | null
  /** レシート 1 枚を複数カテゴリに分ける場合の束 */
  groupId: string | null
  /** 確認待ちの間だけ保持する通知の原文 */
  rawText: string
  updatedAt: number
}

/** 店名からカテゴリへの対応。ユーザーがカテゴリを直したときに学習する */
export interface MerchantRule {
  /** 正規化した店名から決定的に作る */
  id: string
  merchantKey: string
  categoryId: string
  updatedAt: number
}
