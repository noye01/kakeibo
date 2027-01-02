import type { Account } from '../domain/types'
import { native } from '../native'
import { type BundledFace, matchFaces } from './faces'
import { repo } from './repo'

let loading: Promise<readonly BundledFace[]> | undefined
export const loadBundledFaces = (): Promise<readonly BundledFace[]> =>
  (loading ??= native
    ? fetch('/faces.json').then((r) => (r.ok ? (r.json() as Promise<BundledFace[]>) : [])).catch(() => [])
    : Promise.resolve([]))

/** 一度選び直した支払い方法は face が決まっているため、次の起動で戻ることはない */
export const applyBundledFaces = async (accounts: () => Promise<readonly Account[]>): Promise<void> => {
  const faces = await loadBundledFaces()
  if (faces.length === 0) return
  for (const [a, f] of matchFaces(faces, await accounts())) await repo.saveAccount({ id: a.id, kind: a.kind, name: a.name, photo: f.photo })
}
