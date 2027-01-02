import { useEffect, useRef, useState } from 'react'
import { readPayslip, type PayslipReading } from '../domain/payslipPhoto'
import { guessQuad, isConvex, type Pixels, type Point, type Quad } from '../domain/quad'
import { native } from '../native'
import { readPhoto } from '../ocr/client'
import { Sheet } from './Sheet'

/** 読み取りに使う画像の長辺。これより大きい写真は縮める */
const LONG_SIDE = 3600
/** 四隅を推定するときの長辺 */
const SMALL_SIDE = 320
const CORNERS = ['左上', '右上', '右下', '左下'] as const
const KEY_MOVE: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

const pixels = (bitmap: ImageBitmap, side: number): Pixels => {
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** 撮った画像の四隅を合わせて読む。画像も読んだ文字も、閉じたときに残さない */
export function PhotoSheet({ file, onRead, onClose }: { file: File; onRead: (r: PayslipReading) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const bitmap = useRef<ImageBitmap | null>(null)
  const box = useRef<HTMLDivElement>(null)
  /** 画像の幅と高さに対する割合 */
  const [quad, setQuad] = useState<Quad | null>(null)
  const [state, setState] = useState<'ready' | 'reading' | 'failed' | 'unreadable'>('ready')
  const job = useRef<AbortController | null>(null)

  useEffect(() => {
    let closed = false
    createImageBitmap(file, { imageOrientation: 'from-image' }).then((b) => {
      // 読み込んだ後は、端末に残した撮影の控えは要らない
      native?.discardPhoto()
      if (closed) return b.close()
      bitmap.current = b
      const c = canvas.current!
      const k = Math.min(1, 1200 / Math.max(b.width, b.height))
      c.width = b.width * k
      c.height = b.height * k
      c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
      const small = pixels(b, SMALL_SIDE)
      setQuad(guessQuad(small).map((p) => ({ x: p.x / small.width, y: p.y / small.height })) as unknown as Quad)
    }, () => { native?.discardPhoto(); if (!closed) setState('unreadable') })
    return () => {
      closed = true
      job.current?.abort()
      bitmap.current?.close()
      bitmap.current = null
    }
  }, [file])

  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const move = (i: number, p: Point) => quad && setQuad(quad.map((q, n) => (n === i ? { x: clamp(p.x), y: clamp(p.y) } : q)) as unknown as Quad)
  const drag = (i: number, e: React.PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const r = box.current!.getBoundingClientRect()
    move(i, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height })
  }
  const valid = quad !== null && isConvex(quad)
  const read = async (close: () => void) => {
    setState('reading')
    job.current = new AbortController()
    const { signal } = job.current
    try {
      const image = pixels(bitmap.current!, LONG_SIDE)
      const boxes = await readPhoto(image, quad!.map((p) => ({ x: p.x * image.width, y: p.y * image.height })) as unknown as Quad, signal)
      onRead(readPayslip(boxes))
      close()
    } catch (e) {
      if (signal.aborted) return
      console.error(e)
      setState('failed')
    }
  }
  const message = state === 'reading' ? '読み取っています。この画面のままお待ちください。'
    : state === 'failed' ? '読み取れませんでした。共有版では、自宅の PC につながるときにもう一度お試しください。'
    : state === 'unreadable' ? 'この画像は開けません。ほかの画像を選んでください。'
    : quad && !valid ? '4 つの丸が、明細の四隅を囲むように動かしてください。' : ''
  return (
    <Sheet label="写真から読む" onClose={onClose}>
      {(close) => (
        <>
          <h2>明細の四隅に合わせる</h2>
          <p className="m">丸を動かして、明細の表だけを囲んでください。氏名などは囲みの外に出せます。</p>
          <div ref={box} className="photo">
            <canvas ref={canvas} role="img" aria-label="選んだ画像" />
            {quad && (
              <>
                <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} /></svg>
                {quad.map((p, i) => (
                  <button
                    key={CORNERS[i]} type="button" aria-label={`${CORNERS[i]}の角。矢印キーで動かせます`} disabled={state === 'reading'} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => drag(i, e)}
                    onKeyDown={(e) => { const d = KEY_MOVE[e.key]; if (d) { e.preventDefault(); move(i, { x: p.x + d[0] * 0.01, y: p.y + d[1] * 0.01 }) } }}
                  />
                ))}
              </>
            )}
          </div>
          <p className={state === 'reading' ? 'err quiet' : 'err'} role="status">{message}</p>
          <button type="button" className="go" disabled={!valid || state === 'reading'} onClick={() => void read(close)}>{state === 'reading' ? '読み取り中' : 'この範囲を読む'}</button>
        </>
      )}
    </Sheet>
  )
}
