export type TxType = 'income' | 'expense'

/** 日付は端末ローカルの暦日 (YYYY-MM-DD) */
export type IsoDate = string
/** 月は YYYY-MM */
export type YearMonth = string

export interface Transaction {
  id: string
  date: IsoDate
  type: TxType
  /** 円単位の正の整数 */
  amount: number
  categoryId: string
  memo: string
  createdAt: number
  updatedAt: number
  /** 論理削除時刻。未削除は null */
  deletedAt: number | null
  /** カテゴリが推定のままで、ユーザーがまだ確認していない */
  unconfirmed?: boolean
  /** 支払いに使った口座。明細 CSV、カードに対応付けた通知、または手入力で決まる */
  accountId?: string
  /** 実際に使った支払い方法。デビットやタッチ決済のように、別の口座かカードの支払いになるときだけ付く */
  viaAccountId?: string
  /** 入力した人。共有していない端末の記録と、定期取引には付かない */
  createdBy?: string
}

export interface Category {
  id: string
  name: string
  type: TxType
  sortOrder: number
  hidden: boolean
  updatedAt: number
  deletedAt: number | null
}

export interface RecurringRule {
  id: string
  /** 1〜28。月末ずれを避けるため 28 まで */
  dayOfMonth: number
  type: TxType
  amount: number
  categoryId: string
  memo: string
  active: boolean
  /** 最後に取引を生成した月 (YYYY-MM)。未生成は null */
  lastGenerated: YearMonth | null
  /** 支払いに使うカード */
  accountId?: string
  updatedAt: number
  deletedAt: number | null
}

/** 取り込み元。通知はアプリごとに分ける (同じ支払いが複数の経路で届くため) */
export type InboxSource = 'paypay-notice' | 'smbc-vpass-notice' | 'smbc-bank-notice' | 'smbc-debit-mail' | 'suica-notice' | 'csv'

/** pending: 確認待ち / accepted: 取引として登録済み / ignored: 登録しない / merged: 別の経路の記録に統合 */
export type InboxStatus = 'pending' | 'accepted' | 'ignored' | 'merged'

/** 自動で取り込んだ支払いの記録。再取り込みで復活しないよう、処理後も削除しない */
export interface InboxItem {
  /** source と sourceKey から決定的に作る */
  id: string
  source: InboxSource
  sourceKey: string
  date: IsoDate
  /** 読み取れなかった場合は null */
  amount: number | null
  type: TxType
  /** 店名。通知に無ければ空文字 */
  merchant: string
  suggestedCategoryId: string
  status: InboxStatus
  /** merged のとき、統合先の InboxItem */
  mergedInto: string | null
  /** accepted のとき、登録した取引 */
  transactionId: string | null
  /** レシート 1 枚を複数カテゴリに分ける場合の束 */
  groupId: string | null
  /** 明細 CSV から取り込んだ口座 */
  accountId?: string
  /** 確認待ちの理由。transfer: 振替か収支か判定できない / duplicate: 同じ支払いの候補が複数ある */
  reason?: 'transfer' | 'duplicate'
  /** 振替として扱ったとき、作成した振替 (status は ignored) */
  transferId?: string
  /** 確認待ちの間だけ保持する通知の原文 */
  rawText: string
  updatedAt: number
}

/** 店名からカテゴリへの対応。ユーザーがカテゴリを直したときに学習する */
export interface MerchantRule {
  /** 正規化した店名から決定的に作る */
  id: string
  merchantKey: string
  categoryId: string
  /** 収支ではなく振替として扱う。accountId は相手の口座 (現金や未登録の口座は null) */
  transfer?: { accountId: string | null }
  updatedAt: number
}

/**
 * bank: 銀行口座 / card: クレジット / debit: デビット / emoney: 残高型 / touch: iD などのタッチ決済 / cash: 現金
 * securities: NISA などの証券 / stock: 持ち株会 / other: そのほかの資産
 */
export type AccountKind = 'bank' | 'card' | 'debit' | 'emoney' | 'touch' | 'cash' | 'securities' | 'stock' | 'other'

/** 明細 CSV の列番号 (0 始まり)。その列が無ければ null */
export interface StatementColumns {
  date: number
  description: number
  /** 出金額、またはカードの利用額 */
  out: number | null
  in: number | null
  /** 入金を正、出金を負で表す 1 列の金額 */
  signed: number | null
  balance: number | null
}

export interface StatementFormat {
  /** 見出し行から作る照合用のキー。一致しないファイルは取り込まない */
  headerKey: string
  columns: StatementColumns
}

/** カードごとの設定。カード番号は持たない */
export interface CardSettings {
  /** 1〜31。その日がない月は末日になるため、31 は末日締めを表す。未登録は null */
  closingDay: number | null
  paymentDay: number | null
  /** 締め日の何か月後に支払うか */
  paymentMonthOffset: 0 | 1 | 2
  /** 円。無料は 0 */
  annualFee: number
  /** 年会費の対象期間が始まる月 (1〜12) */
  feeMonth: number
  /** ポイント還元率。0.01% 単位の整数 (0.5% は 50) */
  pointRateBp: number
  /** 決済額の目標。期間の両端を含む */
  target: { amount: number; from: IsoDate; to: IsoDate } | null
  /** このカードの利用通知が届く経路。同じ経路を 2 枚以上には割り当てない */
  noticeSource: CardNoticeSource | null
}
export type CardNoticeSource = Extract<InboxSource, 'smbc-vpass-notice'>

/** 自分の口座。口座番号、ID、パスワードは持たない */
export interface Account {
  id: string
  kind: AccountKind
  name: string
  /** 初回の取り込みで確認した CSV の形式 */
  format: StatementFormat | null
  /** 最後に CSV を取り込んだ日 */
  lastImportedOn: IsoDate | null
  /** kind が card のときだけ持つ */
  card?: CardSettings
  /** card: 引き落とし口座 / debit: 銀行口座 / emoney: チャージ元 / touch: 元のカードか口座 */
  linkedAccountId?: string
  /** 使うのを終えた日。選択肢から外れるが、過去の記録には残る */
  endedOn?: IsoDate
  /** 一覧の先頭に固定する */
  pinned?: boolean
  /** kind が emoney のとき。使った日ではなくチャージした日に、チャージ元の支出として数える */
  countOnCharge?: boolean
  /** 証券や持ち株会に投じた金額 (円)。評価益の計算に使う */
  principal?: number
  /** 券面の色 (src/ui/faces.ts)。未指定なら名前から決める */
  face?: string
  /** 券面に使う画像。data:image/jpeg の URL */
  photo?: string
  updatedAt: number
  deletedAt: number | null
}

/** ある日の終わりの残高、または証券の評価額 */
export interface BalanceSnapshot {
  /** accountId と date から決定的に作る */
  id: string
  accountId: string
  date: IsoDate
  /** 円単位の整数。負の値もある */
  amount: number
  source: 'csv' | 'manual'
  updatedAt: number
  /** 入力を取り消した時刻 */
  deletedAt?: number | null
}

/** 収支に含めない資金の移動 */
export interface Transfer {
  id: string
  date: IsoDate
  amount: number
  /** 現金や未登録の口座は null */
  fromAccountId: string | null
  toAccountId: string | null
  /** 取り込んだ CSV の口座。手入力は 'manual' */
  sourceAccountId: string
  memo: string
  updatedAt: number
  deletedAt: number | null
}

/** 月の予算。次の変更まで、以降の月にも適用する */
export interface Budget {
  /** fromMonth から決定的に作る */
  id: string
  fromMonth: YearMonth
  /** 円。0 は予算なし */
  amount: number
  updatedAt: number
}

/** 使ったカード特典 */
export interface CardBenefit {
  id: string
  accountId: string
  date: IsoDate
  name: string
  /** 円に換算した額 */
  value: number
  updatedAt: number
  deletedAt: number | null
}

export type GoalIcon = 'car' | 'cat' | 'trip' | 'home'

export interface SavingGoal {
  id: string
  name: string
  targetAmount: number
  /** 口座の貯金のうち、この目標に割り当てた額 */
  currentAmount: number
  /** 毎月の積み立て額 (円)。達成の見込みの計算に使う */
  monthlyAmount?: number
  icon?: GoalIcon
  updatedAt: number
  deletedAt: number | null
}

/** ローンと、前倒しの返済計画。金融機関への手続きはしない */
export interface Loan {
  id: string
  name: string
  /** balanceOn の時点の残り (円) */
  balance: number
  balanceOn: IsoDate
  /** 年の金利。0.001% 単位の整数 (0.9% は 900) */
  rateMilli: number
  monthlyPayment: number
  /** ボーナス返済。支払月に monthlyPayment へ上乗せする。なければ null */
  bonus: { amount: number; months: number[] } | null
  /** 計画: 毎月の追加 */
  extraMonthly: number
  /** 計画: すぐにまとめて返す額 */
  lumpSum: number
  updatedAt: number
  deletedAt: number | null
}

/** pay: 支給 / tax: 税と社会保険 / saving: 持株会や財形 / other: そのほかの控除 / work: 勤怠 */
export type PayslipSection = 'pay' | 'tax' | 'saving' | 'other' | 'work'
export type PayslipKind = 'salary' | 'bonus'

export interface PayslipItem {
  section: PayslipSection
  /** 明細に書かれた名前のまま */
  name: string
  /** 支給と控除は円 (調整で負になることがある)。勤怠は unit に従う */
  value: number
  /** 勤怠だけに付く。time は分、day は日数 */
  unit?: 'time' | 'day'
}

/** 給与明細の内訳。本人の端末と自宅の PC だけで扱う。氏名、社員番号、会社名、口座番号は持たない */
export interface Payslip {
  id: string
  /** 持ち主。端末を登録するまでの記録には付かない */
  member?: string
  payDate: IsoDate
  /** 対象月 */
  month: YearMonth
  kind: PayslipKind
  items: PayslipItem[]
  gross: number
  deductions: number
  net: number
  /** 収入として数える取引。差引支給額が 0 のときは null */
  transactionId: string | null
  updatedAt: number
  deletedAt: number | null
}
