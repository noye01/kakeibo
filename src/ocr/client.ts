import type { TextBox } from '../domain/payslipPhoto'
import type { Pixels, Quad } from '../domain/quad'
import type { OcrJob, OcrResult } from './worker'

declare const __OCR_FILES__: OcrJob['files']
/** 読み取りの部品を同梱した版かどうか。入れない版では none.ts に置き換わる (vite.config.ts) */
export const canReadPhoto = true

/** 画像の文字を、この端末の中で読む。終わったら、画像と読んだ文字を持つ Worker ごと捨てる */
export const readPhoto = (image: Pixels, quad: Quad, signal: AbortSignal): Promise<TextBox[]> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    const end = (done: () => void) => { worker.terminate(); done() }
    signal.addEventListener('abort', () => end(() => reject(signal.reason)))
    worker.onerror = (e) => end(() => reject(new Error(e.message)))
    worker.onmessage = (e: MessageEvent<OcrResult>) => end(() => ('boxes' in e.data ? resolve(e.data.boxes) : reject(new Error(e.data.error))))
    worker.postMessage({ image, quad, files: __OCR_FILES__ } satisfies OcrJob, [image.data.buffer])
  })
