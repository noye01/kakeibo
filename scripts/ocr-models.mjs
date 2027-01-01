// 端末内の文字読み取りに使うモデルを用意する。大きいのでリポジトリには入れず、ビルド時に取得して内容のハッシュを確かめる。
// PP-OCRv6 small (Apache-2.0、PaddlePaddle)。変換済みのファイルは ppu-paddle-ocr-models の固定した版を使う。
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const BASE = 'https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/raw/60c7c79a407c434c4dee94221703fd3278471f57'
const CACHE = 'node_modules/.cache/kakeibo-ocr'
const MODELS = [
  { name: 'det.ort', path: 'detection/ort/PP-OCRv6_small_det.ort', sha256: 'c21be8d8268f0f45e2693b1d52432a290a56d008f6c1ff28b4baa7c35bab250e' },
  { name: 'rec.ort', path: 'recognition/ort/PP-OCRv6_small_rec.ort', sha256: '40bccd9fa3ae2d14d724bf9d020c8f0edfc801489477b92f7449162a538366df' },
  { name: 'dict.txt', path: 'recognition/ppocrv6_dict.txt', sha256: '41557512862dfe31970cf22407742b629725461dd84c0d8771bde9c87c2202c8' },
]
const hash = (b) => createHash('sha256').update(b).digest('hex')

const load = async ({ path, sha256 }) => {
  const file = join(CACHE, sha256)
  const cached = await readFile(file).catch(() => null)
  if (cached && hash(cached) === sha256) return cached
  const res = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(180_000) })
  if (!res.ok) throw new Error(`読み取りのモデルを取得できません (${res.status}): ${path}`)
  const body = Buffer.from(await res.arrayBuffer())
  if (hash(body) !== sha256) throw new Error(`読み取りのモデルの内容が想定と違います: ${path}`)
  await mkdir(CACHE, { recursive: true })
  await writeFile(`${file}.tmp`, body)
  await rename(`${file}.tmp`, file)
  return body
}

/** 配信するファイル (名前 → 内容) */
export const ocrFiles = async () => {
  const bodies = await Promise.all(MODELS.map(load))
  return new Map(MODELS.map((m, i) => [m.name, bodies[i]]))
}
