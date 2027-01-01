/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { PaddleOcrService } from 'ppu-paddle-ocr/web'
import type { TextBox } from '../domain/payslipPhoto'
import { straighten, type Pixels, type Quad } from '../domain/quad'

declare const self: DedicatedWorkerGlobalScope

export interface OcrJob {
  image: Pixels
  quad: Quad
  /** 自分のサーバーか APK の中にある、モデルの URL */
  files: Record<'det.ort' | 'rec.ort' | 'dict.txt', string>
}
export type OcrResult = { boxes: TextBox[] } | { error: string }

const load = async (url: string): Promise<ArrayBuffer> => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`読み取りの部品を読み込めません (${res.status})`)
  return res.arrayBuffer()
}

const read = async ({ image, quad, files }: OcrJob): Promise<TextBox[]> => {
  const [detection, recognition, charactersDictionary, wasm] = await Promise.all([load(files['det.ort']), load(files['rec.ort']), load(files['dict.txt']), load(wasmUrl)])
  // ppu-paddle-ocr が入れる既定の取得先 (外部の CDN) を使わせない
  ort.env.wasm.wasmPaths = undefined
  ort.env.wasm.wasmBinary = wasm
  ort.env.wasm.numThreads = 1
  const flat = straighten(image, quad)
  const canvas = new OffscreenCanvas(flat.width, flat.height)
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(flat.data), flat.width, flat.height), 0, 0)
  const service = new PaddleOcrService({ model: { detection, recognition, charactersDictionary }, session: { executionProviders: ['wasm'] } })
  await service.initialize()
  const { results } = await service.recognize(canvas as never, { flatten: true })
  return results.map((r) => ({ text: r.text, x: r.box.x, y: r.box.y, width: r.box.width, height: r.box.height }))
}

self.onmessage = (e: MessageEvent<OcrJob>) => {
  read(e.data).then(
    (boxes) => self.postMessage({ boxes } satisfies OcrResult),
    (error: unknown) => self.postMessage({ error: String(error) } satisfies OcrResult),
  )
}
