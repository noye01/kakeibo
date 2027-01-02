import { useEffect, useRef, useState } from 'react'
import type { Account } from '../domain/types'
import { loadBundledFaces } from './bundledFaces'
import { type BundledFace, FACE_IDS, faceBackground, FACES, faceId, type FaceId } from './faces'
import { Form } from './fields'
import { Face } from './method'
import { repo } from './repo'
import { act } from './toast'

/** クレジットカードの縦横比 (ISO/IEC 7810 ID-1) */
const WIDTH = 640
const HEIGHT = 404
const QUALITY = 0.82
const MAX_ZOOM = 4
const STEP = 16

/** 券面を、近い色か実物の画像から選ぶ */
export function FaceForm({ account, close }: { account: Account; close: () => void }) {
  const [face, setFace] = useState<FaceId>(faceId(account))
  const [photo, setPhoto] = useState(account.photo)
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null)
  const [failed, setFailed] = useState(false)
  const [bundled, setBundled] = useState<readonly BundledFace[]>([])
  useEffect(() => { void loadBundledFaces().then(setBundled) }, [])
  const input = useRef<HTMLInputElement>(null)
  const crop = useRef<HTMLCanvasElement>(null)

  const read = async (file: File | undefined) => {
    if (!file) return
    setFailed(false)
    try {
      setBitmap(await createImageBitmap(file, { imageOrientation: 'from-image' }))
    } catch {
      setFailed(true)
    }
  }
  const save = () => {
    const image = bitmap ? crop.current!.toDataURL('image/jpeg', QUALITY) : photo
    close()
    void act(`${account.name} の券面を変えました`, () => repo.saveAccount({ id: account.id, kind: account.kind, name: account.name, face, photo: image }))
  }
  return (
    <Form title="券面を選ぶ" error={null} action="保存する" onSave={save}>
      <div className="face-view">{bitmap ? <Crop ref={crop} bitmap={bitmap} /> : <Face account={{ ...account, face, photo }} />}</div>
      <button type="button" className="ghost" onClick={() => input.current!.click()}>{bitmap || photo ? '別の画像を選ぶ' : '実物の画像を使う'}</button>
      <input ref={input} type="file" accept="image/*" hidden aria-label="券面の画像" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = '' }} />
      {failed && <p className="error" role="alert">この画像は開けません。別の画像を選んでください。</p>}
      <p className="m">券面の画像か、自分のカードを撮った写真を選びます。番号や氏名が写っていたら「番号を隠す」でなぞって消してください。画像は端末に保存し、共有している場合は自宅の PC と相手の端末にも届きます。</p>
      {bundled.length > 0 && <>
        <div className="lab" aria-hidden="true">用意した券面を使う</div>
        <div className="faces" role="group" aria-label="用意した券面">
          {bundled.map((b) => (
            <button key={b.name} type="button" aria-pressed={!bitmap && photo === b.photo} onClick={() => { setPhoto(b.photo); setBitmap(null) }}>
              <i style={{ background: `center / cover url("${b.photo}")` }} />{b.name}
            </button>
          ))}
        </div>
      </>}
      <div className="lab" aria-hidden="true">色を使う</div>
      <div className="faces" role="group" aria-label="券面の色">
        {FACE_IDS.map((id) => (
          <button key={id} type="button" aria-pressed={!bitmap && !photo && id === face} onClick={() => { setFace(id); setPhoto(undefined); setBitmap(null) }}>
            <i style={{ background: faceBackground(id) }} />{FACES[id].name}
          </button>
        ))}
      </div>
    </Form>
  )
}

interface CropProps {
  bitmap: ImageBitmap
  ref: React.RefObject<HTMLCanvasElement | null>
}

interface Mark { x: number; y: number; w: number; h: number }
/** 隠した所の色の数。元の文字を読み取れない粗さにする */
const BLOCKS = 5
/** 平均の色を求めるときの、1 区画の画素数 (縦横) */
const SAMPLE = 32

/** 囲んだ所を、長いほうに沿って区切り、それぞれの平均の色で塗る。縮小の計算はブラウザで違うため、平均は自分で求める */
const hide = (ctx: CanvasRenderingContext2D, bitmap: ImageBitmap, m: Mark) => {
  const small = Object.assign(document.createElement('canvas'), { width: SAMPLE, height: SAMPLE }).getContext('2d', { willReadFrequently: true })!
  const wide = m.w >= m.h
  const w = wide ? m.w / BLOCKS : m.w
  const h = wide ? m.h : m.h / BLOCKS
  for (let i = 0; i < BLOCKS; i++) {
    const x = wide ? m.x + w * i : m.x
    const y = wide ? m.y : m.y + h * i
    small.clearRect(0, 0, SAMPLE, SAMPLE)
    small.drawImage(bitmap, x, y, w, h, 0, 0, SAMPLE, SAMPLE)
    const { data } = small.getImageData(0, 0, SAMPLE, SAMPLE)
    const sum = [0, 0, 0]
    for (let p = 0; p < data.length; p++) if (p % 4 < 3) sum[p % 4] += data[p]
    ctx.fillStyle = `rgb(${sum.map((v) => Math.round(v / SAMPLE ** 2)).join(' ')})`
    ctx.fillRect(x, y, w + 1, h + 1)
  }
}

/** 券面に使う範囲を決め、番号や氏名を消す。見えているとおりに保存する */
function Crop({ bitmap, ref }: CropProps) {
  // 縦長の画像は、全体が入るように横へ倒す
  const upright = bitmap.height > bitmap.width ? 3 : 0
  const [turn, setTurn] = useState(upright)
  const [zoom, setZoom] = useState(1)
  const [at, setAt] = useState({ x: 0, y: 0 })
  const [hiding, setHiding] = useState(false)
  /** 隠した所。元の画像の座標で持つ */
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const grab = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => { setTurn(upright); setZoom(1); setAt({ x: 0, y: 0 }); setMarks([]); setHiding(false) }, [bitmap, upright])

  const [w, h] = turn % 2 ? [bitmap.height, bitmap.width] : [bitmap.width, bitmap.height]
  const scale = Math.max(WIDTH / w, HEIGHT / h) * zoom
  const limit = (v: number, over: number) => Math.min(Math.max(0, over) / 2, Math.max(-Math.max(0, over) / 2, v))
  const x = limit(at.x, w * scale - WIDTH)
  const y = limit(at.y, h * scale - HEIGHT)
  const move = (dx: number, dy: number) => setAt({ x: x + dx, y: y + dy })

  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.resetTransform()
    ctx.fillStyle = '#1c201e'
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.imageSmoothingQuality = 'high'
    ctx.translate(WIDTH / 2 + x, HEIGHT / 2 + y)
    ctx.rotate((turn * Math.PI) / 2)
    ctx.scale(scale, scale)
    ctx.translate(-bitmap.width / 2, -bitmap.height / 2)
    ctx.drawImage(bitmap, 0, 0)
    for (const m of marks) hide(ctx, bitmap, m)
  }, [ref, bitmap, turn, scale, x, y, marks])

  /** 画面の位置を、元の画像の座標に直す */
  const locate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const p = new DOMPoint(((e.clientX - box.left) / box.width) * WIDTH, ((e.clientY - box.top) / box.height) * HEIGHT)
    return e.currentTarget.getContext('2d')!.getTransform().inverse().transformPoint(p)
  }
  const mark = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const from = grab.current!
    const to = locate(e)
    const next = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.max(1, Math.abs(to.x - from.x)), h: Math.max(1, Math.abs(to.y - from.y)) }
    setMarks((all) => [...all.slice(0, -1), next])
  }

  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }
  return (
    <>
      <canvas
        ref={ref} width={WIDTH} height={HEIGHT} tabIndex={0} role="img" aria-label="券面に使う範囲。矢印キーか指で動かす"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab.current = hiding ? locate(e) : { x: e.clientX, y: e.clientY }; if (hiding) setMarks([...marks, { ...grab.current, w: 1, h: 1 }]) }}
        onPointerMove={(e) => {
          if (!grab.current) return
          if (hiding) return mark(e)
          const k = WIDTH / e.currentTarget.getBoundingClientRect().width
          move((e.clientX - grab.current.x) * k, (e.clientY - grab.current.y) * k)
          grab.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerUp={() => { grab.current = null }} onPointerCancel={() => { grab.current = null }}
        onKeyDown={(e) => { const d = ARROWS[e.key]; if (d) { e.preventDefault(); move(...d) } }}
      />
      <div className="crop-tools">
        <label><span className="m">大きさ</span><input type="range" min={1} max={MAX_ZOOM} step={0.05} value={zoom} style={{ '--p': `${((zoom - 1) / (MAX_ZOOM - 1)) * 100}%` }} onChange={(e) => setZoom(Number(e.target.value))} /></label>
        <button type="button" className="ghost" onClick={() => setTurn((t) => (t + 1) % 4)}>回す</button>
      </div>
      <div className="pair-b">
        <button type="button" className={hiding ? 'ghost on' : 'ghost'} aria-pressed={hiding} onClick={() => setHiding(!hiding)}>番号を隠す</button>
        <button type="button" className="ghost" disabled={marks.length === 0} onClick={() => setMarks(marks.slice(0, -1))}>隠した所を戻す</button>
      </div>
      {hiding && <p className="m" role="status">隠したい所を、斜めになぞって囲みます。</p>}
    </>
  )
}
