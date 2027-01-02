import { useEffect, useState } from 'react'
import { db } from '../db/db'
import { DEFAULT_CARD } from '../domain/cards'
import type { Account } from '../domain/types'
import { native } from '../native'
import { type BundledFace, linkFor, matchFaces, missingMethods } from './faces'
import { repo } from './repo'

let loading: Promise<readonly BundledFace[]> | undefined
export const loadBundledFaces = (): Promise<readonly BundledFace[]> =>
  (loading ??= native
    ? fetch('/faces.json').then((r) => (r.ok ? (r.json() as Promise<BundledFace[]>) : [])).catch(() => [])
    : Promise.resolve([]))

export const useBundledFaces = (): readonly BundledFace[] => {
  const [faces, setFaces] = useState<readonly BundledFace[]>([])
  useEffect(() => { void loadBundledFaces().then(setFaces) }, [])
  return faces
}

/** 用意した支払い方法のうち、まだないもの (only を渡すと、その 1 件だけ) を追加する。続けて押しても増えないよう、保存する直前に調べ直す */
export const addPreparedMethods = async (faces: readonly BundledFace[], only?: string): Promise<void> => {
  const accounts = await db.accounts.toArray()
  for (const m of missingMethods(faces, accounts)) {
    if (only && m.id !== only) continue
    await repo.saveAccount({ id: m.id, kind: m.kind, name: m.name, linkedAccountId: linkFor(m, accounts), endedOn: undefined, face: undefined, photo: m.photo })
    if (m.kind === 'card') await repo.saveCard(m.id, { ...DEFAULT_CARD, ...m.card })
  }
}

/** 一度選び直した支払い方法は face が決まっているため、次の起動で戻ることはない */
export const applyBundledFaces = async (accounts: () => Promise<readonly Account[]>): Promise<void> => {
  const faces = await loadBundledFaces()
  if (faces.length === 0) return
  for (const [a, f] of matchFaces(faces, await accounts())) await repo.saveAccount({ id: a.id, kind: a.kind, name: a.name, photo: f.photo })
}
