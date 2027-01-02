import { describe, expect, it } from 'vitest'
import { isAccount } from '../src/domain/backup'
import { FACE_IDS, FACES, faceId, guessFace, type FaceLook } from '../src/ui/faces'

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
