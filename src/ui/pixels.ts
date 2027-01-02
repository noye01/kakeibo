import type { Pixels } from '../domain/quad'

/** 画像を、長辺が side 以下になるように縮めて読む */
export const pixels = (bitmap: ImageBitmap, side: number): Pixels => {
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
