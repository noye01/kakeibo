import { isIsoDate } from './date'
import { isValidAmount } from './money'
import type { IsoDate, StatementColumns, StatementFormat } from './types'

export interface StatementRow {
  date: IsoDate
  description: string
  /** 円単位の正の整数 */
  amount: number
  direction: 'in' | 'out'
  /** 取引後の残高。列が無ければ null */
  balance: number | null
}

export interface Statement {
  rows: StatementRow[]
  /** 日付はあるが、金額を読み取れなかった行数 */
  unreadable: number
}

/** 金融機関の CSV は Shift_JIS が多い。UTF-8 として正しくなければ Shift_JIS とみなす */
export const decodeCsv = (bytes: ArrayBuffer | Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('shift_jis').decode(bytes)
  }
}

export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell.trim())
    if (row.some((c) => c !== '')) rows.push(row)
    row = []
    cell = ''
  }
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') cell += s[++i]
      else quoted = false
    } else if (c === '"' && cell.trim() === '') {
      quoted = true
      cell = ''
    } else if (c === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (c === '\n' || c === '\r') endRow()
    else cell += c
  }
  endRow()
  return rows
}

export const parseStatementDate = (s: string): IsoDate | null => {
  const t = s.normalize('NFKC').trim()
  const m = /^(\d{4})\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})\s*日?(?:\s.*)?$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t)
  if (!m) return null
  const date = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`
  return isIsoDate(date) ? date : null
}

/** 符号付きの円。空欄や「-」だけの欄は null */
export const parseSignedYen = (s: string | undefined): number | null => {
  const t = (s ?? '').normalize('NFKC').replace(/[,\s¥円]/g, '').replace(/^[−‐―ー▲△]/, '-')
  if (!/^[+-]?\d+(?:\.0+)?$/.test(t)) return null
  const n = Number(t)
  return Number.isSafeInteger(n) ? n || 0 : null
}

const HEADERS: ReadonlyArray<[keyof StatementColumns, RegExp]> = [
  ['date', /^(?:年月日|日付|お?取引日付?|ご?利用日|ご?利用年月日|お取り扱い日|勘定日|計算日)/],
  ['balance', /残高/],
  ['signed', /^(?:入出金|受払)(?:金額|額)?(?:\(円\))?$/],
  ['out', /^(?:お?引き?出し|お?支払い?金額|出金|払い?出し|ご?利用金額|ご?利用額|お?引落)/],
  ['in', /^(?:お?預け?入れ|お?預り|入金|受入)/],
  ['description', /摘要|内容|利用店|利用先|店名|加盟店|お取り?扱い|明細|相手/],
]

const headerKeyOf = (row: readonly string[]) => row.map((c) => c.normalize('NFKC').replace(/\s/g, '')).join('|')

const HEADER_SEARCH_ROWS = 20

/** 見出し行から列を推定する。見出しが無ければ、最初の明細行の形から推定する */
export const guessFormat = (rows: readonly string[][]): StatementFormat | null => {
  for (const row of rows.slice(0, HEADER_SEARCH_ROWS)) {
    const found: Partial<Record<keyof StatementColumns, number>> = {}
    row.forEach((c, i) => {
      const name = c.normalize('NFKC').replace(/\s/g, '')
      const kind = HEADERS.find(([k, re]) => found[k] === undefined && re.test(name))?.[0]
      if (kind) found[kind] = i
    })
    if (found.date === undefined || (found.out ?? found.in ?? found.signed) === undefined) continue
    const { date, description, signed } = found
    const single = found.out === undefined && found.in === undefined
    return {
      headerKey: headerKeyOf(row),
      columns: {
        date,
        description: description ?? date,
        out: found.out ?? null,
        in: found.in ?? null,
        signed: single ? (signed ?? null) : null,
        balance: found.balance ?? null,
      },
    }
  }
  const first = rows.find((r) => r.some((c) => parseStatementDate(c)))
  if (!first) return null
  const date = first.findIndex((c) => parseStatementDate(c))
  const out = first.findIndex((c, i) => i > date && parseSignedYen(c) !== null)
  const description = first.findIndex((c, i) => i !== date && i !== out && c !== '' && parseSignedYen(c) === null && !parseStatementDate(c))
  if (out < 0 || description < 0) return null
  return { headerKey: '', columns: { date, description, out, in: null, signed: null, balance: null } }
}

/** 見出し行。見出しのない形式では undefined */
export const headerRow = (rows: readonly string[][], format: StatementFormat): string[] | undefined =>
  format.headerKey === '' ? undefined : rows.slice(0, HEADER_SEARCH_ROWS).find((r) => headerKeyOf(r) === format.headerKey)

/** 登録済みの形式と同じ見出しを持つか */
export const matchesFormat = (rows: readonly string[][], format: StatementFormat): boolean =>
  format.headerKey === ''
    ? guessFormat(rows)?.headerKey === ''
    : headerRow(rows, format) !== undefined

export const readStatement = (rows: readonly string[][], c: StatementColumns): Statement => {
  const out: StatementRow[] = []
  let unreadable = 0
  const at = (r: readonly string[], i: number | null) => (i === null ? null : parseSignedYen(r[i]))
  for (const r of rows) {
    const date = parseStatementDate(r[c.date] ?? '')
    if (!date) continue
    // 入金を正、出金を負にそろえる。カードの返品は利用額が負になる
    const net = c.signed !== null ? at(r, c.signed) : (at(r, c.in) ?? 0) - (at(r, c.out) ?? 0)
    const amount = Math.abs(net ?? 0)
    if (!isValidAmount(amount)) {
      unreadable++
      continue
    }
    out.push({
      date,
      description: (r[c.description] ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim(),
      amount,
      direction: net! > 0 ? 'in' : 'out',
      balance: at(r, c.balance),
    })
  }
  return { rows: out, unreadable }
}

/** 残高の推移と合う方を採り、古い順に並べる */
export const inOrder = (rows: readonly StatementRow[]): StatementRow[] => {
  const reversed = rows.toReversed()
  const first = rows[0], last = rows.at(-1)
  if (!first || !last || first.date < last.date) return [...rows]
  if (first.date > last.date) return reversed
  const consistent = (rs: readonly StatementRow[]) =>
    rs.every((r, i) => {
      const prev = rs[i - 1]
      if (!prev || prev.balance === null || r.balance === null) return true
      return prev.balance + (r.direction === 'in' ? r.amount : -r.amount) === r.balance
    })
  return !consistent(rows) && consistent(reversed) ? reversed : [...rows]
}

/** 最後の明細の後の残高 */
export const closingBalance = (rows: readonly StatementRow[]): { date: IsoDate; amount: number } | null => {
  const last = inOrder(rows).at(-1)
  return last && last.balance !== null ? { date: last.date, amount: last.balance } : null
}

/**
 * 明細ごとの照合用キー。期間が重なるファイルを取り込んでも同じ明細は同じキーになる。
 * 内容がすべて同じ明細は、同じ日の中での出現順で区別する。
 */
export const withKeys = (accountId: string, rows: readonly StatementRow[]): Array<StatementRow & { key: string }> => {
  const seen = new Map<string, number>()
  return inOrder(rows).map((r) => {
    const base = [accountId, r.date, r.direction, r.amount, r.description, r.balance ?? ''].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...r, key: `${base}|${n}` }
  })
}

/** 自分の口座間の移動、カード代金、現金の引き出しなど、収支とは限らない摘要 */
const MAY_BE_TRANSFER = /カード|クレジット|振込|振替|フリコミ|フリカエ|チャージ|PAYPAY|ペイペイ|証券|シヨウケン|ショウケン|ATM|現金|引出|送金|ことら/i
const SALARY = /給与|給料|賞与|キユウヨ|キュウヨ|シヨウヨ|ショウヨ/

export const mayBeTransfer = (description: string) => MAY_BE_TRANSFER.test(description) && !SALARY.test(description)
export const isSalary = (description: string) => SALARY.test(description)
