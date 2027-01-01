export interface Point { x: number; y: number }
/** 左上、右上、右下、左下の順 */
export type Quad = readonly [Point, Point, Point, Point]
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** 長方形 (0,0)-(w,h) の点を、四隅 q の中の点へ移す射影変換 */
export const homography = (q: Quad, w: number, h: number): ((x: number, y: number) => Point) => {
  const [a, b, c, d] = q
  const [dx1, dx2, sx] = [b.x - c.x, d.x - c.x, a.x - b.x + c.x - d.x]
  const [dy1, dy2, sy] = [b.y - c.y, d.y - c.y, a.y - b.y + c.y - d.y]
  const det = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / det
  const k = (dx1 * sy - sx * dy1) / det
  const [m11, m12, m21, m22] = [b.x - a.x + g * b.x, d.x - a.x + k * d.x, b.y - a.y + g * b.y, d.y - a.y + k * d.y]
  return (x, y) => {
    const [u, v] = [x / w, y / h]
    const z = g * u + k * v + 1
    return { x: (m11 * u + m12 * v + a.x) / z, y: (m21 * u + m22 * v + a.y) / z }
  }
}

/** 四隅が、上から時計回りのへこみのない四角形になっているか */
export const isConvex = (q: Quad): boolean =>
  q.every((p, i) => {
    const [n, m] = [q[(i + 1) % 4], q[(i + 2) % 4]]
    return (n.x - p.x) * (m.y - n.y) - (n.y - p.y) * (m.x - n.x) > 0
  })

/** 直したあとの長辺。小さい写真は広げたほうが、細かい字を読みやすい */
const LONG_SIDE = 2400
const MAX_ENLARGE = 1.5
/** 1 画素の色を、縦横それぞれこの数の点の平均で決める */
const SAMPLES = 3
/** 平均する範囲の広さ (直したあとの画素の数)。画面を撮ったときの縞を弱める */
const SPREAD = 1.6

/** 四隅で囲んだ範囲を、正面から見た長方形に直す */
export const straighten = (src: Pixels, q: Quad): Pixels => {
  const w = Math.max(distance(q[0], q[1]), distance(q[3], q[2]))
  const h = Math.max(distance(q[0], q[3]), distance(q[1], q[2]))
  const scale = Math.min(MAX_ENLARGE, LONG_SIDE / Math.max(w, h))
  const [width, height] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
  const at = homography(q, width, height)
  const out = new Uint8ClampedArray(width * height * 4)
  const { data } = src
  const [right, bottom] = [src.width - 1, src.height - 1]
  const steps = Array.from({ length: SAMPLES }, (_, i) => ((i + 0.5) / SAMPLES - 0.5) * SPREAD)
  const n = SAMPLES * SAMPLES
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // 1 画素の中では、射影のゆがみは無視できる。中心と、右と下への動きだけを求める
      const p = at(x + 0.5, y + 0.5)
      const u = at(x + 1.5, y + 0.5)
      const v = at(x + 0.5, y + 1.5)
      const [ux, uy, vx, vy] = [u.x - p.x, u.y - p.y, v.x - p.x, v.y - p.y]
      let r = 0
      let g = 0
      let b = 0
      for (let j = 0; j < SAMPLES; j++)
        for (let i = 0; i < SAMPLES; i++) {
          const sx = Math.min(right, Math.max(0, Math.floor(p.x + ux * steps[i] + vx * steps[j])))
          const sy = Math.min(bottom, Math.max(0, Math.floor(p.y + uy * steps[i] + vy * steps[j])))
          const o = (sy * src.width + sx) * 4
          r += data[o]
          g += data[o + 1]
          b += data[o + 2]
        }
      const o = (y * width + x) * 4
      out[o] = r / n
      out[o + 1] = g / n
      out[o + 2] = b / n
      out[o + 3] = 255
    }
  return { data: out, width, height }
}

/** 明るい画面や紙の四隅を推定する。見つからなければ、少し内側の長方形を返す。縮小した画像で呼ぶ */
export const guessQuad = ({ data, width, height }: Pixels): Quad => {
  const size = width * height
  const light = new Uint8Array(size)
  const count = new Uint32Array(256)
  for (let i = 0; i < size; i++) count[(light[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8)]++
  // 大津の方法で、明るい側と暗い側を分ける
  const total = count.reduce((a, c, v) => a + c * v, 0)
  let [threshold, best, n, acc] = [0, -1, 0, 0]
  for (let v = 0; v < 255; v++) {
    n += count[v]
    acc += count[v] * v
    if (n === 0 || n === size) continue
    const between = (total * (n / size) - acc) ** 2 / (n * (size - n))
    if (between > best) [best, threshold] = [between, v]
  }
  // いちばん大きい、明るいかたまり
  const seen = new Uint8Array(size)
  let blob: number[] = []
  for (let s = 0; s < size; s++) {
    if (seen[s] || light[s] <= threshold) continue
    const stack = [s]
    const found: number[] = []
    seen[s] = 1
    while (stack.length > 0) {
      const p = stack.pop()!
      found.push(p)
      const x = p % width
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width])
        if (q >= 0 && q < size && !seen[q] && light[q] > threshold) { seen[q] = 1; stack.push(q) }
    }
    if (found.length > blob.length) blob = found
  }
  const corner = (score: (x: number, y: number) => number): Point => {
    let [top, at] = [-Infinity, 0]
    for (const p of blob) {
      const s = score(p % width, Math.floor(p / width))
      if (s > top) [top, at] = [s, p]
    }
    return { x: at % width, y: Math.floor(at / width) }
  }
  const quad: Quad = [corner((x, y) => -x - y), corner((x, y) => x - y), corner((x, y) => x + y), corner((x, y) => y - x)]
  const area = Math.abs(quad.reduce((a, p, i) => a + p.x * quad[(i + 1) % 4].y - quad[(i + 1) % 4].x * p.y, 0)) / 2
  if (blob.length > size * 0.15 && isConvex(quad) && blob.length > area * 0.6) return quad
  const [l, t, r, b] = [width * 0.06, height * 0.06, width * 0.94, height * 0.94]
  return [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }]
}
