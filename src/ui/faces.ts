import type { CSSProperties } from 'react'
import type { Account, AccountKind, CardSettings } from '../domain/types'

/** 券面の色。実物の色に近づけたもので、ロゴや絵柄は含めない。色に状態の意味はない */
export interface FaceLook {
  name: string
  /** 左上から右下へ */
  stops: readonly string[]
  /** 明るい券面。文字を黒にする */
  light?: boolean
}
export const FACES = {
  graphite: { name: 'チャコール', stops: ['#343937', '#1c201e'] },
  black: { name: 'ブラック', stops: ['#2c2d30', '#0a0a0b'] },
  white: { name: 'ホワイト', stops: ['#fbfbf9', '#d5d9d6'], light: true },
  silver: { name: 'シルバー', stops: ['#d6dade', '#a3a9ae'], light: true },
  gold: { name: 'ゴールド', stops: ['#e0c684', '#ab8a45'], light: true },
  goldGray: { name: 'ゴールドグレー', stops: ['#c2baa8', '#958d7b'], light: true },
  green: { name: 'グリーン', stops: ['#0e7350', '#084a33'] },
  pastel: { name: 'パステルグリーン', stops: ['#d3ebd2', '#98cca9'], light: true },
  aurora: { name: 'オーロラ', stops: ['#dccbf0', '#a9d6e6', '#bdebd2'], light: true },
  red: { name: 'レッド', stops: ['#d6002b', '#a00020'] },
  orange: { name: 'オレンジ', stops: ['#c2410c', '#963107'] },
  pink: { name: 'ピンク', stops: ['#f6cfda', '#e297b0'], light: true },
  purple: { name: 'パープル', stops: ['#5f3da3', '#37236b'] },
  blue: { name: 'ブルー', stops: ['#1b5cb0', '#12386f'] },
  navy: { name: 'ネイビー', stops: ['#26356a', '#121a36'] },
  brown: { name: 'ブラウン', stops: ['#6b5a50', '#403029'] },
} as const satisfies Record<string, FaceLook>
export type FaceId = keyof typeof FACES
export const FACE_IDS = Object.keys(FACES) as FaceId[]

/** 名前からの初期値。上から順に調べる。色が合わなければ、あとから選び直せる */
const GUESS: ReadonlyArray<readonly [RegExp, FaceId]> = [
  [/ゴールド|gold/i, 'gold'],
  [/プラチナ|ブラック|platinum|black/i, 'black'],
  [/olive|オリーブ/i, 'pastel'],
  [/paypay\s*カード/i, 'black'],
  [/paypay|ペイペイ|d\s*払い|d\s*カード|楽天ペイ|メルペイ/i, 'red'],
  [/au\s*pay|au\s*ペイ/i, 'orange'],
  [/suica|スイカ|りそな|三井住友|smbc|line|ファミペイ|ゆうちょ|view|ビュー/i, 'green'],
  [/icoca|イコカ|みずほ|jcb|セゾン/i, 'blue'],
  [/pasmo|パスモ|イオン|waon/i, 'pink'],
  [/楽天|エポス|epos/i, 'silver'],
  [/オリコ|orico|nanaco|amazon/i, 'black'],
  [/三菱|ufj/i, 'red'],
]
export const guessFace = (name: string): FaceId => GUESS.find(([p]) => p.test(name))?.[1] ?? 'graphite'

export const faceId = (a: Pick<Account, 'name' | 'face'>): FaceId => (a.face && Object.hasOwn(FACES, a.face) ? (a.face as FaceId) : guessFace(a.name))

export const faceBackground = (id: FaceId): string => `linear-gradient(135deg, ${FACES[id].stops.join(', ')})`

/** 小さな券面で、画像の下側に重ねる影。文字を読めるようにする */
const SHADE = 'linear-gradient(180deg, transparent 40%, rgb(0 0 0 / 0.6) 54%, rgb(0 0 0 / 0.75))'

/** 券面を敷く要素に渡す。画像は受け取るときに形式を検証している。大きな券面では影を敷かず、文字の下にだけ帯を置く */
export const faceProps = (a: Pick<Account, 'name' | 'face' | 'photo'>, small = false): { style: CSSProperties; kind: string } => {
  if (a.photo) return { style: { background: `${small ? `${SHADE}, ` : ''}center / cover url("${a.photo}")` }, kind: ' photo-face' }
  const id = faceId(a)
  return { style: { background: faceBackground(id) }, kind: 'light' in FACES[id] ? ' light' : '' }
}

/**
 * APK に同梱した券面の画像。カード会社の著作物なので、リポジトリと CI の成果物には含めない。
 * 手元のビルドで dist-android/faces.json を置いたときだけ使える。ないときは空になる
 */
export interface BundledFace {
  name: string
  /** data:image/jpeg の URL */
  photo: string
  kinds: readonly AccountKind[]
  /** 支払い方法の名前に当てはめる正規表現。前から順に調べ、当てはまるものがあれば後は使わない */
  patterns: readonly string[]
  /** 1 枚しかないカード。候補が 2 つ以上あれば、どれか決められないため割り当てない */
  single?: boolean
  /** まとめて追加できる支払い方法。デビットとクレジットを兼ねるカードは 2 件になる */
  methods?: readonly PreparedMethod[]
}
export interface PreparedMethod {
  /** 端末ごとに追加しても、同期したときに 1 件にまとまるよう固定にする */
  id: string
  name: string
  kind: 'card' | 'debit'
  card?: Pick<CardSettings, 'closingDay' | 'paymentDay' | 'paymentMonthOffset'>
  /** 引き落とし口座の名前に当てはめる正規表現 */
  link?: string
}

const fits = (pattern: string, name: string) => new RegExp(pattern, 'i').test(name.normalize('NFKC'))

/** まだ登録していないもの。終了したものは、登録済みとして扱う */
export const missingMethods = (faces: readonly BundledFace[], accounts: readonly Account[]): Array<PreparedMethod & { photo: string }> =>
  faces.flatMap((f) =>
    (f.methods ?? [])
      .filter((m) => !accounts.some((a) => a.deletedAt === null && (a.id === m.id || (a.kind === m.kind && f.patterns.some((p) => fits(p, a.name))))))
      .map((m) => ({ ...m, photo: f.photo })),
  )

/** 引き落とし口座。候補が 1 つに決まらなければ、あとで選んでもらう */
export const linkFor = (m: PreparedMethod, accounts: readonly Account[]): string | undefined => {
  const banks = m.link ? accounts.filter((a) => a.kind === 'bank' && a.deletedAt === null && a.endedOn === undefined && fits(m.link!, a.name)) : []
  return banks.length === 1 ? banks[0]!.id : undefined
}

/** 券面をまだ選んでいない支払い方法に、名前から画像を決める */
export const matchFaces = (faces: readonly BundledFace[], accounts: readonly Account[]): ReadonlyArray<readonly [Account, BundledFace]> =>
  faces.flatMap((f) => {
    const living = accounts.filter((a) => a.deletedAt === null && f.kinds.includes(a.kind))
    const hits = f.patterns.map((p) => living.filter((a) => fits(p, a.name))).find((x) => x.length > 0) ?? []
    if (f.single && hits.length > 1) return []
    return hits.filter((a) => !a.face && !a.photo).map((a) => [a, f] as const)
  })
