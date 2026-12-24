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
