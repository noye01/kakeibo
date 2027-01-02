import { describe, expect, it } from 'vitest'
import { accountBalance, totalAssets } from '../src/domain/accounts'
import {
  closingBalance, decodeCsv, guessFormat, matchesFormat, mayBeTransfer, parseCsv, parseSignedYen, parseStatementDate, readStatement, withKeys,
} from '../src/domain/statement'

const BANK = [
  '年月日,お引出し,お預入れ,お取り扱い内容,残高',
  '2026/12/3,"1,200",,テスト商店,"98,800"',
  '2026/12/5,,"300,000",給与 テスト社,"398,800"',
].join('\r\n')

const read = (text: string) => {
  const rows = parseCsv(text)
  return readStatement(rows, guessFormat(rows)!.columns)
}

describe('明細 CSV', () => {
  it('引用符・改行・BOM を扱う', () => {
    expect(parseCsv('\uFEFFa,"b ""x"", c"\r\n\r\n"1\n2",3')).toEqual([['a', 'b "x", c'], ['1\n2', '3']])
  })

  it('Shift_JIS と UTF-8 を判別する', () => {
    expect(decodeCsv(new Uint8Array([0x93, 0xfa, 0x95, 0x74]))).toBe('日付')
    expect(decodeCsv(new TextEncoder().encode('日付'))).toBe('日付')
  })

  it('日付と金額の表記ゆれ', () => {
    expect(['2026/1/5', '2026年1月5日', '20260105', '2026-01-05 10:00'].map(parseStatementDate)).toEqual(Array(4).fill('2026-01-05'))
    expect(parseStatementDate('2026/2/30')).toBeNull()
    expect(['1,200', '¥1,200', '-1,200', '▲1,200', '-', '', 'abc'].map(parseSignedYen)).toEqual([1200, 1200, -1200, -1200, null, null, null])
  })

  it('入金・出金の 2 列と残高を読む', () => {
    expect(read(BANK).rows).toEqual([
      { date: '2026-12-03', description: 'テスト商店', amount: 1200, direction: 'out', balance: 98800 },
      { date: '2026-12-05', description: '給与 テスト社', amount: 300000, direction: 'in', balance: 398800 },
    ])
  })

  it('入出金が 1 列の形式を読む', () => {
    const { rows } = read('取引日,入出金(円),取引後残高(円),入出金内容\n20261203,-500,9500,テスト商店\n20261204,1000,10500,利息')
    expect(rows.map((r) => [r.direction, r.amount, r.balance, r.description])).toEqual([
      ['out', 500, 9500, 'テスト商店'], ['in', 1000, 10500, '利息'],
    ])
  })

  it('見出しのないカード明細を読み、返品は入金とする', () => {
    const { rows } = read('テスト 太郎 様,1234-****,テストカード\n2026/12/01,テスト書店,1500,１,１,1500,\n2026/12/02,テスト書店,-500,１,１,-500,')
    expect(rows.map((r) => [r.direction, r.amount, r.description])).toEqual([['out', 1500, 'テスト書店'], ['in', 500, 'テスト書店']])
  })

  it('金額を読めない行を数え、日付のない合計行は無視する', () => {
    const s = read('利用日,利用店名,利用金額\n2026/12/01,A,100\n2026/12/02,B,不明\n合計,,100')
    expect(s.rows).toHaveLength(1)
    expect(s.unreadable).toBe(1)
  })

  it('見出しが変わった形式は一致しない', () => {
    const format = guessFormat(parseCsv(BANK))!
    expect(matchesFormat(parseCsv(BANK), format)).toBe(true)
    expect(matchesFormat(parseCsv('日付,出金,入金\n2026/12/1,1,'), format)).toBe(false)
    expect(guessFormat(parseCsv('a,b\n1,2'))).toBeNull()
  })

  it('新しい順の明細でも、最後の残高を選ぶ', () => {
    const newest = read('日付,出金,入金,摘要,残高\n2026/12/5,200,,B,700\n2026/12/5,100,,A,900').rows
    expect(closingBalance(newest)).toEqual({ date: '2026-12-05', amount: 700 })
    expect(closingBalance(newest.toReversed())).toEqual({ date: '2026-12-05', amount: 700 })
  })

  it('同じ内容の明細を区別し、並び順が逆でも同じキーになる', () => {
    const rows = read('利用日,利用店名,利用金額\n2026/12/01,A,100\n2026/12/01,A,100\n2026/12/02,B,100').rows
    const keys = withKeys('x', rows).map((r) => r.key)
    expect(new Set(keys).size).toBe(3)
    expect(new Set(withKeys('x', rows.toReversed()).map((r) => r.key))).toEqual(new Set(keys))
  })

  it('振替の可能性がある摘要', () => {
    expect(['ミツイスミトモカード (カ', '振込 ヤマダ', 'PAYPAY チャージ'].every(mayBeTransfer)).toBe(true)
    expect(mayBeTransfer('給与振込')).toBe(false)
    expect(mayBeTransfer('テスト商店')).toBe(false)
  })
})

describe('残高', () => {
  const base = { updatedAt: 1, deletedAt: null }
  it('基準日の翌日以降の取引と振替だけを加減し、カードを合計から除く', () => {
    const snap = [{ id: 's', accountId: 'a', date: '2026-12-10', amount: 1000, source: 'csv' as const, updatedAt: 1 }]
    const tx = (date: string, amount: number) =>
      ({ ...base, id: date, date, type: 'expense' as const, amount, categoryId: 'c', memo: '', createdAt: 1, accountId: 'a' })
    const tr = { ...base, id: 't', date: '2026-12-12', amount: 50, fromAccountId: 'b', toAccountId: 'a', sourceAccountId: 'b', memo: '' }
    const b = accountBalance('a', snap, [tx('2026-12-10', 1), tx('2026-12-11', 300)], [tr])!
    expect(b).toEqual({ amount: 750, asOf: '2026-12-10' })
    expect(accountBalance('z', snap, [], [])).toBeNull()
    const acc = (id: string, kind: 'bank' | 'card') => ({ ...base, id, kind, name: id, format: null, lastImportedOn: null })
    expect(totalAssets([acc('a', 'bank'), acc('c', 'card')], new Map([['a', b], ['c', b]]))).toBe(750)
  })
})
