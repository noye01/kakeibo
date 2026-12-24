import type { Category, Transaction } from './types'

const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** 取引の CSV (UTF-8 BOM 付き、Excel で文字化けしない) */
export const transactionsToCsv = (txs: readonly Transaction[], categories: readonly Category[]): string => {
  const names = new Map(categories.map((c) => [c.id, c.name]))
  const rows = txs
    .filter((t) => t.deletedAt === null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt))
    .map((t) =>
      [t.date, t.type === 'income' ? '収入' : '支出', String(t.amount), names.get(t.categoryId) ?? '', t.memo]
        .map(esc)
        .join(','),
    )
  return '﻿' + ['日付,区分,金額,カテゴリ,メモ', ...rows].join('\r\n') + '\r\n'
}
