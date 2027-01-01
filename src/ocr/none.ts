import type { readPhoto as read } from './client'

/** 読み取りの部品を入れない版 (GitHub Pages) で、client.ts の代わりに使う (vite.config.ts) */
export const canReadPhoto = false
export const readPhoto: typeof read = () => Promise.reject(new Error('この版では写真を読めません'))
