import type { Category, TxType } from './types'

const seed: Array<[string, string, TxType]> = [
  ['cat-food', '食費', 'expense'],
  ['cat-daily', '日用品', 'expense'],
  ['cat-housing', '住居', 'expense'],
  ['cat-utility', '水道光熱', 'expense'],
  ['cat-telecom', '通信', 'expense'],
  ['cat-transport', '交通', 'expense'],
  ['cat-medical', '医療', 'expense'],
  ['cat-leisure', '娯楽', 'expense'],
  ['cat-other-ex', 'その他', 'expense'],
  ['cat-salary', '給与', 'income'],
  ['cat-other-in', 'その他収入', 'income'],
]

/** 固定 ID にすることで、別端末で初期化したデータをインポートしても重複しない */
export const defaultCategories = (): Category[] =>
  seed.map(([id, name, type], i) => ({
    id,
    name,
    type,
    sortOrder: i,
    hidden: false,
    updatedAt: 0,
    deletedAt: null,
  }))
