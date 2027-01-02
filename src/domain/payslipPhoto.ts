/** 写真から読んだ文字と、その位置 */
export interface TextBox {
  text: string
  x: number
  y: number
  width: number
  height: number
}
export interface PayslipReading {
  gross: string | null
  deductions: string | null
  net: string | null
  items: Array<{ name: string; text: string }>
}

/** 読み取りのモデルは、日本の漢字を中国の字形で返すことがある */
const GLYPHS: Record<string, string> = {
  额: '額', 费: '費', 课: '課', 对: '対', 总: '総', 险: '険', 税: '税', 残: '残', 给: '給', 实: '実', 绩: '績', 养: '養', 业: '業', 职: '職', 迟: '遅', 资: '資', 间: '間', 时: '時', 计: '計', 财: '財', 爱: '愛', 勤: '勤',
}
export const fixText = (text: string): string => [...text.normalize('NFKC')].map((c) => GLYPHS[c] ?? c).join('').replace(/\s+/g, '').replace(/(?<=[ァ-ヶ])-/g, 'ー').replaceAll('丰当', '手当').replaceAll('有体', '有休')

const VALUE = /^[-−▲△]?[¥\\]?\d[\d,.:]*(?:円|日|時間|h)?$/
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/
/** 名前、番号、会社、口座など、残さないと決めたもの。日付と見出しも除く */
const IGNORED = /氏名|社員|従業員|会社|口座|銀行|支店|番号|所属|部署|部門|コード|住所|電話|支給日|支払日|年月|\d月|振込/
const isValue = (t: string) => VALUE.test(t)
const isLabel = (t: string) => JAPANESE.test(t) && !isValue(t)

const GROSS = /^総支給|^支給(?:額)?合計|^支給総額|^支給計/
const DEDUCTIONS = /^控除(?:額)?合計|^控除総額|^控除計|^総控除/
const NET = /^差引|^手取/

type Box = TextBox & { mid: number; right: number }
type Pair = [name: string, text: string]

/** 左隣の文字を名前とみなす (横並び) */
const leftOf = (v: Box, boxes: readonly Box[]): Box | undefined =>
  boxes.filter((b) => b !== v && b.x + b.width / 2 < v.x && Math.abs(b.mid - v.mid) < Math.max(b.height, v.height) * 0.6).sort((a, b) => b.right - a.right)[0]
/** すぐ上の文字を名前とみなす (縦並び) */
const above = (v: Box, boxes: readonly Box[]): Box | undefined =>
  boxes
    .filter((b) => b !== v && b.mid < v.y && v.y - (b.y + b.height) < v.height * 1.5 && Math.min(b.right, v.right) - Math.max(b.x, v.x) > -v.height * 2)
    .sort((a, b) => {
      // 列がずれて重ならないときは、高さが近いものの中で横に近いほうを選ぶ
      const gap = (q: Box) => Math.max(0, Math.max(q.x, v.x) - Math.min(q.right, v.right)) + (v.y - q.y)
      return gap(a) - gap(b)
    })[0]

const pairsBy = (find: typeof leftOf, boxes: readonly Box[]): Pair[] =>
  boxes.filter((b) => isValue(b.text)).flatMap((v): Pair[] => {
    const name = find(v, boxes)
    return name && isLabel(name.text) ? [[name.text, v.text]] : []
  })

/** 名前と額が 1 つの文字列として読まれたものを分ける */
const split = (text: string): Pair | null => {
  const m = /^(.*[^\d\s,.:¥\\▲△−-])([-−▲△]?[¥\\]?\d[\d,.:]*)$/.exec(text)
  return m && JAPANESE.test(m[1]) && /[,.:]|\d{3}/.test(m[2]) ? [m[1], m[2]] : null
}

/** 名前と値を組にする。紙面が横並びか縦並びかは、組が多くできるほうに決める */
export const readPayslip = (input: readonly TextBox[]): PayslipReading => {
  const boxes = input.map((b) => ({ ...b, text: fixText(b.text), mid: b.y + b.height / 2, right: b.x + b.width })).filter((b) => b.text !== '')
  const joined = boxes.flatMap((b) => { const p = split(b.text); return p ? [p] : [] })
  const [row, column] = [pairsBy(leftOf, boxes), pairsBy(above, boxes)]
  const out: PayslipReading = { gross: null, deductions: null, net: null, items: [] }
  for (const [raw, text] of [...joined, ...(column.length > row.length ? column : row)]) {
    const name = raw.replace(/^[・:*※]+|[・:*※]+$/g, '').slice(0, 30)
    if (!JAPANESE.test(name) || IGNORED.test(name)) continue
    if (GROSS.test(name)) out.gross ??= text
    else if (DEDUCTIONS.test(name)) out.deductions ??= text
    else if (NET.test(name)) out.net ??= text
    else if (!out.items.some((i) => i.name === name)) out.items.push({ name, text })
  }
  return out
}

/** 読んだ文字を、金額の欄に入れる形にする。桁区切りの「,」は「.」と読まれることがある */
export const moneyText = (text: string): string => text.replace(/[¥\\円]/g, '').replace(/^[−▲△]/, '-').replace(/\.(?=\d{3}(?:\D|$))/g, ',').replaceAll(',', '')
