import type { Send } from './engine'

/** 自宅の外では応答が返らないため、早めに打ち切る */
const TIMEOUT_MS = 10_000

/** 配信元の家計簿サーバーを呼ぶ。端末の認証には HttpOnly Cookie を使う */
export const request = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: unknown }> => {
  const res = await fetch(path, {
    method,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  return { status: res.status, body: await res.json() }
}

export const webSend: Send = (path, body) => request('POST', path, body)
