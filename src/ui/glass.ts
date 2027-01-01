import { useEffect, useRef, type RefObject } from 'react'

/**
 * ガラスの屈折。縁に近い画素ほど内側の像をずらす変位マップを作り、背景に掛ける。
 * backdrop-filter に SVG フィルターを使えるのは Chromium だけなので、ほかはぼかしのまま表示する。
 */
const CHROMIUM = /Chrome\//.test(navigator.userAgent)
/** GPU を使えない環境では屈折の計算が重く、エミュレーターは停止する。ぼかしだけにする */
const hasGpu = (): boolean => {
  const gl = document.createElement('canvas').getContext('webgl')
  if (!gl) return false
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return !/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(name)
}
let refracts: boolean | undefined
const canRefract = () => (refracts ??= CHROMIUM && hasGpu())
const NS = 'http://www.w3.org/2000/svg'
const made = new Set<string>()
let defs: SVGDefsElement | null = null

const host = () => {
  if (defs) return defs
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  defs = document.createElementNS(NS, 'defs')
  svg.append(defs)
  document.body.append(svg)
  return defs
}

const displacementMap = (w: number, h: number, bezel: number): string => {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(w, h)
  const r = h / 2
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const dx = i + 0.5 - Math.min(Math.max(i + 0.5, r), w - r)
      const dy = j + 0.5 - r
      const length = Math.hypot(dx, dy) || 1
      const edge = Math.min(1, Math.max(0, 1 - (r - length) / bezel))
      const k = edge * edge * (3 - 2 * edge) * 0.98
      image.data.set([128 - (dx / length) * k * 127, 128 - (dy / length) * k * 127, 128, 255], (j * w + i) * 4)
    }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

export interface GlassShape {
  /** 曲がる縁の幅 (px) */
  bezel: number
  /** ずらす量 (px) */
  power: number
  blur?: number
}

const refract = (el: HTMLElement, { bezel, power, blur = 1 }: GlassShape) => {
  const w = el.offsetWidth
  const h = el.offsetHeight
  if (!w || !h) return
  const id = `glass-${w}-${h}-${bezel}-${power}`
  if (!made.has(id)) {
    made.add(id)
    // 色ごとに倍率を変え、縁に分光した色を出す
    const channel = (n: number, scale: number, matrix: string) =>
      `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${n}"/><feColorMatrix in="d${n}" values="${matrix}" result="c${n}"/>`
    const filter = document.createElementNS(NS, 'filter')
    for (const [k, v] of Object.entries({
      id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB',
    }))
      filter.setAttribute(k, String(v))
    filter.innerHTML =
      `<feImage href="${displacementMap(w, h, bezel)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>` +
      channel(1, power * 1.12, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0') +
      channel(2, power, '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0') +
      channel(3, power * 0.88, '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0') +
      '<feBlend in="c1" in2="c2" mode="screen" result="a"/><feBlend in="a" in2="c3" mode="screen"/>'
    host().append(filter)
  }
  el.style.backdropFilter = `blur(${blur}px) url(#${id}) saturate(1.5)`
}

/** 大きさが変わるたびに、屈折を付け直す */
export const useGlass = ({ bezel, power, blur }: GlassShape): RefObject<HTMLSpanElement | null> => {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || !canRefract()) return
    const observer = new ResizeObserver(() => refract(el, { bezel, power, blur }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [bezel, power, blur])
  return ref
}

export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
