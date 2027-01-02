import { describe, expect, it } from 'vitest'
import { isAccount } from '../src/domain/backup'
import type { Account } from '../src/domain/types'
import { type BundledFace, FACE_IDS, FACES, faceId, guessFace, type FaceLook, linkFor, matchFaces, missingMethods } from '../src/ui/faces'

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('券面', () => {
  it.each(FACE_IDS)('%s の上の文字は、どこでも 4.5:1 以上になる', (id) => {
    const face: FaceLook = FACES[id]
    for (const stop of face.stops) expect(contrast(stop, face.light ? '#111111' : '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })
  it('名前から近い色を選び、選んだ色を優先する', () => {
    expect(guessFace('テストゴールド')).toBe('gold')
    expect(guessFace('PayPay')).toBe('red')
    expect(guessFace('PayPay カード')).toBe('black')
    expect(guessFace('カード A')).toBe('graphite')
    expect(faceId({ name: 'PayPay', face: 'blue' })).toBe('blue')
    expect(faceId({ name: 'PayPay', face: 'toString' })).toBe('red')
  })
  it('画像は JPEG の data URL だけを受け取る', () => {
    const account = { id: 'a', kind: 'card', name: 'x', format: null, lastImportedOn: null, updatedAt: 1, deletedAt: null }
    expect(isAccount({ ...account, photo: 'data:image/jpeg;base64,AAAA' })).toBe(true)
    for (const photo of ['https://example.com/a.jpg', 'data:image/svg+xml;base64,AAAA', 'data:image/jpeg;base64,AA") , url("x', `data:image/jpeg;base64,${'A'.repeat(600_001)}`])
      expect(isAccount({ ...account, photo })).toBe(false)
  })
})

describe('同梱した券面', () => {
  const account = (name: string, over: Partial<Account> = {}): Account => ({ id: name, kind: 'card', name, format: null, lastImportedOn: null, updatedAt: 1, deletedAt: null, ...over })
  const faces: BundledFace[] = [
    { name: '一枚だけ', photo: 'A', kinds: ['card'], patterns: ['テスト.*ゴールド', 'テスト'], single: true },
    { name: '兼用', photo: 'B', kinds: ['card', 'debit'], patterns: ['みほん'] },
  ]
  const match = (...accounts: Account[]) => matchFaces(faces, accounts).map(([a, f]) => `${a.name}:${f.name}`)
  it('名前で決め、1 枚だけのカードは候補が複数なら割り当てない', () => {
    expect(match(account('テスト ゴールド'), account('テスト2'))).toEqual(['テスト ゴールド:一枚だけ'])
    expect(match(account('テスト'))).toEqual(['テスト:一枚だけ'])
    expect(match(account('テスト1'), account('テスト2'))).toEqual([])
    expect(match(account('みほん'), account('みほんデビット', { kind: 'debit' }))).toHaveLength(2)
  })
  it('選んだ券面、別の種別、削除済みは変えない', () => {
    expect(match(account('みほん', { face: 'red' }), account('みほん', { photo: 'C' }), account('みほん銀行', { kind: 'bank' }), account('みほん', { deletedAt: 1 }))).toEqual([])
    // 選び済みのカードも候補に数える
    expect(match(account('テスト1', { face: 'red' }), account('テスト2'))).toEqual([])
  })
  it('登録済みか終了済みのものは、追加の候補に出さない', () => {
    const set: BundledFace[] = [{ name: '兼用', photo: 'B', kinds: ['card', 'debit'], patterns: ['みほん'], methods: [{ id: 'p-card', name: 'みほん クレジット', kind: 'card' }, { id: 'p-debit', name: 'みほん デビット', kind: 'debit' }] }]
    const ids = (...accounts: Account[]) => missingMethods(set, accounts).map((m) => m.id)
    expect(ids()).toEqual(['p-card', 'p-debit'])
    expect(ids(account('ミホン'), account('みほん銀行', { kind: 'bank' }))).toEqual(['p-card', 'p-debit'])
    expect(ids(account('みほんカード', { endedOn: '2026-01-01' }))).toEqual(['p-debit'])
    // 名前を変えても、もう一度は出さない。削除したら、追加し直せる
    expect(ids(account('別の名前', { id: 'p-card' }))).toEqual(['p-debit'])
    expect(ids(account('みほん', { id: 'p-card', deletedAt: 1 }))).toEqual(['p-card', 'p-debit'])
  })
  it('引き落とし口座は、候補が 1 つのときだけ決める', () => {
    const m = { id: 'x', name: 'x', kind: 'card' as const, link: 'みほん' }
    expect(linkFor(m, [account('みほん銀行', { kind: 'bank' }), account('みほん')])).toBe('みほん銀行')
    expect(linkFor(m, [account('みほん銀行', { kind: 'bank' }), account('みほん第二', { kind: 'bank' })])).toBeUndefined()
    expect(linkFor(m, [])).toBeUndefined()
  })
})
