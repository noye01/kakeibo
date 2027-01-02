import { describe, expect, it } from 'vitest'
import { fixText, moneyText, readPayslip, type TextBox } from '../src/domain/payslipPhoto'
import { guessQuad, homography, isConvex, straighten, type Quad } from '../src/domain/quad'
import { applyPhoto, type Draft } from '../src/ui/payslipDraft'

const at = (text: string, x: number, y: number, width = text.length * 20): TextBox => ({ text, x, y, width, height: 20 })

describe('写真の文字を明細にする', () => {
  it('横並びの明細を読み、合計と項目を分ける', () => {
    const r = readPayslip([
      at('支给', 0, 0), at('控除', 400, 0),
      at('基本給', 0, 40), at('250,000', 200, 41), at('健康保险', 400, 40), at('12.000', 600, 40),
      at('時間外手当 30,000', 0, 80), at('所得税', 400, 80), at('6,000', 600, 79),
      at('総支給额', 0, 120), at('280,000', 200, 120), at('控除合計', 400, 120), at('18,000', 600, 120),
      at('残業時間', 0, 160), at('12:30', 200, 160), at('差引支給額', 400, 160), at('262,000', 600, 160),
    ])
    expect(r).toMatchObject({ gross: '280,000', deductions: '18,000', net: '262,000' })
    expect(r.items.map((i) => [i.name, i.text]).sort()).toEqual([['健康保険', '12.000'], ['基本給', '250,000'], ['所得税', '6,000'], ['残業時間', '12:30'], ['時間外手当', '30,000']].sort())
    expect(moneyText('12.000')).toBe('12000')
  })
  it('縦並びの明細は、上の名前と組にする', () => {
    const r = readPayslip([
      at('基本給', 0, 0), at('役職手当', 150, 0), at('総支給額', 300, 0), at('250,000', 10, 30), at('10,000', 160, 30), at('260,000', 310, 30),
      at('健康保険', 0, 80), at('住民税', 150, 80), at('控除合計', 300, 80), at('12,000', 10, 110), at('8,000', 160, 110), at('20,000', 310, 110),
    ])
    expect(r).toEqual({ gross: '260,000', deductions: '20,000', net: null, items: [{ name: '基本給', text: '250,000' }, { name: '役職手当', text: '10,000' }, { name: '健康保険', text: '12,000' }, { name: '住民税', text: '8,000' }] })
  })
  it('氏名、番号、口座などは取り込まない', () => {
    const r = readPayslip([at('社員番号', 0, 0), at('123456', 200, 0), at('銀行振込額', 0, 40), at('262,000', 200, 40), at('口座番号', 0, 80), at('7654321', 200, 80), at('架空会社 1,234', 0, 120)])
    expect(r.items).toEqual([])
    expect(fixText('ポ-タル 1 2')).toBe('ポータル12')
  })
  it('前回の項目に当てはめ、確かめられないものに印を付ける', () => {
    const draft: Draft = {
      kind: 'salary', payDate: '2027-01-25', offset: 0, before: undefined, totals: { gross: '', deductions: '', net: '' },
      items: [
        { key: 1, section: 'pay', name: '基本給', text: '1' }, { key: 2, section: 'work', name: '残業時間', unit: 'time', text: '' }, { key: 3, section: 'tax', name: '住民税', text: '9' },
      ],
    }
    const r = applyPhoto(draft, { gross: '250.000', deductions: null, net: 'x', items: [{ name: '基本給', text: '250,000' }, { name: '残莱時間', text: '12:30' }, { name: '財形貯蓄', text: '5,000' }] }, [])
    expect(r.draft.items.map((i) => [i.name, i.section, i.text, i.unsure])).toEqual([
      ['基本給', 'pay', '250,000', false], ['残業時間', 'work', '12:30', true], ['住民税', 'tax', '9', true], ['財形貯蓄', 'saving', '5,000', true],
    ])
    const matched = applyPhoto(draft, { gross: '250,000', deductions: '9', net: null, items: [{ name: '基本給', text: '250,000' }, { name: '残業時間', text: '9:00' }] }, [])
    expect(matched.draft.items.map((i) => i.unsure)).toEqual([false, true, false])
    expect([r.draft.totals, r.found]).toEqual([{ gross: '250,000', deductions: '', net: '' }, 4])
  })
})

describe('傾きの補正', () => {
  const quad: Quad = [{ x: 30, y: 20 }, { x: 170, y: 35 }, { x: 160, y: 120 }, { x: 20, y: 110 }]
  it('長方形の四隅が、指定した四隅に移る', () => {
    const f = homography(quad, 100, 50)
    for (const [i, [x, y]] of [[0, 0], [100, 0], [100, 50], [0, 50]].entries()) {
      expect(f(x!, y!).x).toBeCloseTo(quad[i]!.x)
      expect(f(x!, y!).y).toBeCloseTo(quad[i]!.y)
    }
    expect([isConvex(quad), isConvex([quad[0], quad[2], quad[1], quad[3]])]).toEqual([true, false])
  })
  it('暗い背景の中の明るい四角形を見つけて、まっすぐにする', () => {
    const [width, height] = [200, 150]
    const data = new Uint8ClampedArray(width * height * 4).fill(30)
    const inside = (x: number, y: number) => quad.every((p, i) => { const n = quad[(i + 1) % 4]!; return (n.x - p.x) * (y - p.y) - (n.y - p.y) * (x - p.x) >= 0 })
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (inside(x, y)) data.fill(230, (y * width + x) * 4, (y * width + x) * 4 + 4)
    const found = guessQuad({ data, width, height })
    for (const [i, p] of found.entries()) expect(Math.hypot(p.x - quad[i]!.x, p.y - quad[i]!.y)).toBeLessThan(4)
    const flat = straighten({ data, width, height }, quad)
    expect(flat.data[(Math.floor(flat.height / 2) * flat.width + 5) * 4]).toBeGreaterThan(200)
  })
  it('見つからないときは、内側の長方形にする', () => {
    const data = new Uint8ClampedArray(100 * 100 * 4).fill(30)
    data.fill(250, 5000 * 4, 5005 * 4)
    expect(guessQuad({ data, width: 100, height: 100 })[0]).toEqual({ x: 6, y: 6 })
  })
})
