import type { KakeiboDB } from '../db/db'
import { syncAll, type Send } from './engine'

/** 画面と Service Worker が同時に同期しないようにする */
export const syncExclusively = (db: KakeiboDB, send: Send): Promise<void> =>
  navigator.locks.request('kakeibo-sync', () => syncAll(db, send))
