import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KakeiboDB } from '../src/db/db'
import { createRepository } from '../src/db/repository'
import { accountBalance } from '../src/domain/accounts'
import { DEFAULT_CARD } from '../src/domain/cards'
import { inboxId } from '../src/domain/merchant'
import { parseSuicaNotice, type RawNotice } from '../src/domain/notice'

const OSAIFU = 'com.felicanetworks.mfm.main'
const at = (h: number, m = 0, day = 10) => new Date(2027, 1, day, h, m).getTime()
// 形は実機で確認したもの。金額は架空
const suica = (text: string, postedAt: number, title = 'モバイルSuica'): RawNotice => ({ id: `${postedAt}`, packageName: OSAIFU, title, text, postedAt })
const enter = (balance: number, t: number) => suica(`支払いなし 残高:${balance}円`, t)
const pay = (spent: number, balance: number, t: number) => suica(`-${spent}円 残高:${balance.toLocaleString('en')}円`, t)
const vpass = (amount: number, merchant: string, postedAt: number): RawNotice => ({
  id: `v${postedAt}`, packageName: 'com.smbc_card.vpass', title: 'ご利用のお知らせ', text: `ご利用先店名:${merchant}\n利用取引:買物\n利用金額:${amount}円`, postedAt,
})

describe('parseSuicaNotice', () => {
  it('入場と支払いを読み分ける', () => {
    expect(parseSuicaNotice(enter(5000, at(9)))).toMatchObject({ spent: 0, noPayment: true, balance: 5000, date: '2027-02-10' })
    expect(parseSuicaNotice(pay(211, 4789, at(9)))).toMatchObject({ spent: 211, noPayment: false, balance: 4789 })
  })
  it('ほかのサービスと、残高のない通知は使わない', () => {
    expect(parseSuicaNotice(suica('-500円 残高:100円', at(9), '楽天Edy'))).toBeNull()
    expect(parseSuicaNotice(suica('メンテナンスのお知らせ', at(9)))).toBeNull()
  })
})

describe('モバイル Suica の取り込み', () => {
  let db: KakeiboDB
  let repo: ReturnType<typeof createRepository>
  let bank: string
  let id: string
  let now: number
  beforeEach(async () => {
    now = at(20)
    db = new KakeiboDB(`suica-${Math.random()}`)
    repo = createRepository(db, () => now++)
    bank = await repo.saveAccount({ kind: 'bank', name: 'テスト銀行' })
    id = await repo.saveAccount({ kind: 'emoney', name: 'モバイル Suica', linkedAccountId: bank, countOnCharge: true })
  })
  afterEach(() => db.delete())

  const txs = async () => (await db.transactions.toArray()).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
  const transfers = async () => (await db.transfers.toArray()).filter((t) => t.deletedAt === null)
  const balance = async () => accountBalance(id, await db.balanceSnapshots.toArray(), await txs(), await transfers())?.amount

  it('入場の次の支払いを運賃として確認なしで登録し、使った日に数える設定へ変える', async () => {
    const list = [enter(5000, at(9)), pay(211, 4789, at(9, 30))]
    expect(await repo.ingestNotices(list)).toEqual({ accepted: 1, pending: 0, merged: 0 })
    expect(await txs()).toMatchObject([{ amount: 211, categoryId: 'cat-transport', memo: 'Suica の運賃', accountId: id, unconfirmed: false }])
    expect((await db.accounts.get(id))?.countOnCharge).toBe(false)
    expect(await balance()).toBe(4789)
    expect(await repo.ingestNotices(list)).toEqual({ accepted: 0, pending: 0, merged: 0 })
    expect(await txs()).toHaveLength(1)
  })

  it('入場のない支払いはカテゴリ未確認にし、直しても次の支払いに影響しない', async () => {
    await repo.ingestNotices([pay(150, 1000, at(9)), pay(160, 840, at(10))])
    const [a] = await txs()
    expect(a).toMatchObject({ memo: 'Suica の支払い', unconfirmed: true, categoryId: 'cat-other-ex' })
    await repo.updateTransaction(a!.id, { ...a!, accountId: undefined, categoryId: 'cat-food' })
    expect((await txs())[1]).toMatchObject({ unconfirmed: true, categoryId: 'cat-other-ex' })
  })

  it('定期券の区間内の出場と、出場の通知の取りこぼしの後は、買い物を運賃にしない', async () => {
    await repo.ingestNotices([enter(1000, at(8)), enter(1000, at(8, 30)), pay(100, 900, at(9)), enter(900, at(10)), pay(120, 780, at(15))])
    expect((await txs()).map((t) => t.memo)).toEqual(['Suica の支払い', 'Suica の支払い'])
  })

  it('残高が増えた分はチャージ元からの振替にし、支出に数えない', async () => {
    await repo.ingestNotices([pay(200, 300, at(9)), enter(4300, at(10)), pay(200, 8100, at(10, 30))])
    expect((await transfers()).map((t) => [t.amount, t.fromAccountId, t.toAccountId])).toEqual([[4000, bank, id], [4000, bank, id]])
    expect((await txs()).map((t) => t.amount)).toEqual([200, 200])
    expect(await balance()).toBe(8100)
  })

  it('アプリで記録したチャージを重ねて記録しない', async () => {
    await repo.ingestNotices([enter(300, at(9))])
    await repo.addCharge(id, '2027-02-10', 1000)
    await repo.ingestNotices([pay(200, 1100, at(10))])
    expect(await transfers()).toHaveLength(1)
  })

  it('最初の通知より前に手で入れた残高との差は、チャージにも支出にもしない', async () => {
    await repo.ingestNotices([vpass(4000, 'モバイルSuica', at(9))])
    await repo.saveBalance(id, '2027-02-10', 5500)
    expect(await balance()).toBe(5500)
    await repo.ingestNotices([pay(200, 5400, at(10))])
    expect((await transfers()).map((t) => t.amount)).toEqual([4000])
    expect((await txs()).map((t) => t.amount)).toEqual([200])
    expect(await db.inboxItems.where('status').equals('pending').count()).toBe(0)
    expect(await balance()).toBe(5400)
  })

  it('通知の後に残高を手で直しても、次の通知までのチャージは 1 件だけ記録する', async () => {
    await repo.ingestNotices([enter(500, at(9))])
    await repo.saveBalance(id, '2027-02-10', 4600)
    await repo.ingestNotices([pay(200, 4300, at(10))])
    expect((await transfers()).map((t) => t.amount)).toEqual([4000])
    expect(await db.inboxItems.where('status').equals('pending').count()).toBe(0)
    // 直した値が間違っていても、次の通知の残高で正しくなる
    await repo.saveBalance(id, '2027-02-10', 9999)
    await repo.ingestNotices([pay(100, 4200, at(11))])
    expect(await transfers()).toHaveLength(1)
    expect(await balance()).toBe(4200)
  })

  it('通知のない減少は確認待ちにし、登録しても残高は変わらない', async () => {
    await repo.ingestNotices([enter(1000, at(9)), pay(200, 500, at(9, 30))])
    const [item] = await db.inboxItems.where('status').equals('pending').toArray()
    expect(item).toMatchObject({ amount: 300, source: 'suica-notice' })
    await repo.acceptInboxItem(item!.id, 300, 'cat-food')
    expect((await txs()).map((t) => t.amount).sort()).toEqual([200, 300])
    expect(await balance()).toBe(500)
  })

  it('カードの通知のチャージは、順序にかかわらず 1 件の振替にする', async () => {
    const card = await repo.saveAccount({ kind: 'card', name: 'テストカード' })
    await repo.saveCard(card, { ...DEFAULT_CARD, noticeSource: 'smbc-vpass-notice' })
    await repo.ingestNotices([enter(300, at(9))])
    await repo.ingestNotices([vpass(4000, 'モバイルSuica', at(10)), enter(4300, at(11)), enter(5300, at(12)), vpass(1000, 'モバイルSuica', at(12, 1))])
    expect((await transfers()).map((t) => [t.amount, t.fromAccountId]).sort()).toEqual([[1000, card], [4000, card]])
    expect(await txs()).toEqual([])
    expect(await balance()).toBe(5300)
  })

  const addCard = async () => {
    const card = await repo.saveAccount({ kind: 'card', name: 'テストカード' })
    await repo.saveCard(card, { ...DEFAULT_CARD, noticeSource: 'smbc-vpass-notice' })
    return card
  }
  const charges = async () => (await transfers()).map((t) => [t.amount, t.fromAccountId]).sort()

  it('Suica の通知より先にカードの通知が届いても、チャージを支出にしない', async () => {
    const card = await addCard()
    await repo.ingestNotices([vpass(4000, 'モバイルSuica', at(9))])
    await repo.ingestNotices([enter(4500, at(10)), pay(200, 4300, at(10, 30))])
    expect(await charges()).toEqual([[4000, card]])
    expect((await txs()).map((t) => t.amount)).toEqual([200])
    expect(await db.inboxItems.where('status').equals('pending').count()).toBe(0)
  })

  it('2 回分のチャージのうち、カードの通知がない分だけを残高の増加から補う', async () => {
    const card = await addCard()
    await repo.ingestNotices([pay(200, 500, at(9))])
    await repo.ingestNotices([vpass(4000, 'モバイルSuica', at(10))])
    await repo.ingestNotices([enter(8500, at(11))])
    expect(await charges()).toEqual([[4000, bank], [4000, card]].sort())
    expect(await balance()).toBe(8500)
  })

  it('合計で記録したチャージは、遅れて届いたカードの通知で 1 回ずつに分ける', async () => {
    const card = await addCard()
    await repo.ingestNotices([pay(200, 500, at(9)), enter(5500, at(11))])
    expect(await charges()).toEqual([[5000, bank]])
    await repo.ingestNotices([vpass(4000, 'モバイルSuica', at(11, 5))])
    expect(await charges()).toEqual([[1000, bank], [4000, card]])
    await repo.ingestNotices([vpass(1000, 'モバイルSuica', at(11, 6)), pay(200, 5300, at(11, 30))])
    expect(await charges()).toEqual([[1000, card], [4000, card]])
    expect(await balance()).toBe(5300)
    expect(await db.inboxItems.where('status').equals('pending').count()).toBe(0)
  })

  const named = (amount: number, card: string, shop: string, t: number): RawNotice => ({
    id: `n${t}`, packageName: 'com.smbc_card.vpass', title: 'ご利用のお知らせ', postedAt: t,
    text: `◇ご利用カード：${card}　◇日時：2027/02/10 10:00　◇利用先：${shop}　◇金額：${amount}円`,
  })

  it('通知のカード名からチャージ元を決め、未設定のチャージ元も埋める', async () => {
    const silver = await repo.saveAccount({ kind: 'card', name: 'テスト シルバー' })
    await repo.saveAccount({ id, kind: 'emoney', name: 'モバイル Suica', linkedAccountId: undefined })
    await repo.ingestNotices([
      pay(200, 500, at(9)), named(1000, 'テストシルバーＪＣＢ（Ｘ）', 'ＪＲ東日本モバイルＳｕｉｃａ', at(10)), enter(5500, at(11)),
    ])
    expect(await charges()).toEqual([[1000, silver], [4000, silver]])
    expect((await txs()).map((t) => t.amount)).toEqual([200])
  })

  it('読めなかった頃に確認待ちになった通知を読み直すと、チャージになり、確認待ちを消しても残る', async () => {
    const silver = await repo.saveAccount({ kind: 'card', name: 'テスト シルバー' })
    const n = named(1000, 'テストシルバーＪＣＢ（Ｘ）', 'ＪＲ東日本モバイルＳｕｉｃａ', at(10))
    // 0.6.4 までは、1 行に並んだ通知の利用先に金額まで含めて読んでいた
    const merchant = 'JR東日本モバイルSuica ◇金額:1000円'
    const old = inboxId('smbc-vpass-notice', `${n.postedAt}||${merchant}`)
    await db.inboxItems.add({
      id: old, source: 'smbc-vpass-notice', sourceKey: `${n.postedAt}||${merchant}`, date: '2027-02-10', amount: null, type: 'expense', merchant,
      suggestedCategoryId: 'cat-transport', status: 'pending', mergedInto: null, transactionId: null, groupId: null, rawText: n.text, updatedAt: now,
    })
    await repo.ingestNotices([n])
    expect(await charges()).toEqual([[1000, silver]])
    await repo.ignoreInboxItem(old)
    await repo.ingestNotices([n, enter(1500, at(11))])
    expect(await charges()).toEqual([[1000, silver]])
    expect(await txs()).toEqual([])
    expect(await db.inboxItems.where('status').equals('pending').count()).toBe(0)
  })

  it('Olive の利用を、通知に対応付けた別のカードの支払いにしない', async () => {
    const card = await addCard()
    await repo.ingestNotices([named(700, 'Ｏｌｉｖｅ', 'テストマート', at(9)), named(800, '別の名前のカード', 'テストマート', at(10))])
    expect((await txs()).map((t) => [t.amount, t.accountId])).toEqual([[700, undefined], [800, card]])
  })

  it('店名のわからない利用は「その他」で登録し、カードが決まっても費目の確認を求める', async () => {
    const card = await repo.saveAccount({ kind: 'card', name: 'Olive クレジット' })
    await repo.ingestNotices([named(700, 'Ｏｌｉｖｅ シルバー／クレジット', 'Visa加盟店', at(9))])
    expect(await txs()).toMatchObject([{ accountId: card, categoryId: 'cat-other-ex', memo: 'Visa加盟店', unconfirmed: true }])
  })

  it('Olive のデビットは引き落とし口座の支払いにし、口座の明細と 1 件にまとめる', async () => {
    await repo.saveAccount({ kind: 'card', name: 'Olive クレジット' })
    const debit = await repo.saveAccount({ kind: 'debit', name: 'Olive デビット', linkedAccountId: bank })
    await repo.ingestNotices([named(700, 'Ｏｌｉｖｅ シルバー／デビット', 'テストマート', at(9))])
    expect(await txs()).toMatchObject([{ accountId: bank, viaAccountId: debit }])
    const statement = { rows: [{ date: '2027-02-10', description: 'テストマート', direction: 'out' as const, amount: 700, balance: null }], unreadable: 0 }
    const format = { headerKey: 'k', columns: { date: 0, description: 1, out: 2, in: null, signed: null, balance: null } }
    expect(await repo.importStatement(bank, statement, format, '2027-02-28')).toMatchObject({ merged: 1, accepted: 0 })
    expect(await txs()).toMatchObject([{ accountId: bank, viaAccountId: debit }])
  })

  const mail = (amount: number, postedAt: number): RawNotice => ({
    id: `m${postedAt}`, packageName: 'com.microsoft.office.outlook', title: 'smbc-debit@smbc-card.com', postedAt,
    text: `いつもＯｌｉｖｅフレキシブルペイをご利用頂きありがとうございます。 ◇利用日 ：2027/02/10 ${new Date(postedAt).toTimeString().slice(0, 8)} ◇利用先 ：iDデビット ◇利用金額：${amount}円`,
  })

  it('デビットのメールは引き落とし口座の支払いにして費目の確認を求め、口座の明細と 1 件にまとめる', async () => {
    const debit = await repo.saveAccount({ kind: 'debit', name: 'Olive デビット', linkedAccountId: bank })
    await repo.ingestNotices([mail(700, at(9))])
    await repo.ingestNotices([mail(700, at(9))])
    expect(await txs()).toMatchObject([{ amount: 700, accountId: bank, viaAccountId: debit, categoryId: 'cat-other-ex', unconfirmed: true }])
    const statement = { rows: [{ date: '2027-02-10', description: 'テストマート', direction: 'out' as const, amount: 700, balance: null }], unreadable: 0 }
    const format = { headerKey: 'k', columns: { date: 0, description: 1, out: 2, in: null, signed: null, balance: null } }
    expect(await repo.importStatement(bank, statement, format, '2027-02-28')).toMatchObject({ merged: 1, accepted: 0 })
    expect(await txs()).toHaveLength(1)
  })

  it('デビットのメールを、同じデビットの通知とはまとめ、同じ金額のクレジットの支払いとはまとめない', async () => {
    await repo.saveAccount({ kind: 'card', name: 'Olive クレジット' })
    await repo.saveAccount({ kind: 'debit', name: 'Olive デビット', linkedAccountId: bank })
    const credit = named(700, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(9))
    const late = named(800, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(13))
    const push = named(700, 'Ｏｌｉｖｅ シルバー／デビット', 'テスト書店', at(11))
    expect(await repo.ingestNotices([credit, mail(700, at(10)), push, mail(800, at(12)), late])).toEqual({ accepted: 4, pending: 0, merged: 1 })
  })

  it('カードを決められない利用は、覚えた店でも確認を求め、選んでから確認済みにする', async () => {
    await repo.ingestNotices([named(700, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(9)), named(800, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(10))])
    const [a, b] = await txs()
    const card = await repo.saveAccount({ kind: 'card', name: 'Olive クレジット' })
    await repo.reviewTransaction(a!.id, { accountId: card })
    await repo.reviewTransaction(a!.id, { categoryId: 'cat-daily' })
    expect(await db.transactions.get(a!.id)).toMatchObject({ accountId: card, categoryId: 'cat-daily', unconfirmed: true })
    await repo.confirmTransactions([a!.id])
    expect(await db.transactions.get(a!.id)).toMatchObject({ unconfirmed: false })
    expect(await db.transactions.get(b!.id)).toMatchObject({ categoryId: 'cat-daily', unconfirmed: true })
  })

  it('カードが未定だった記録は、同じ通知がもう一度届くとカードだけを補い、手で選んだものは変えない', async () => {
    const notices = [named(700, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(9)), named(800, 'Ｏｌｉｖｅ シルバー／クレジット', 'テストマート', at(10))]
    await repo.ingestNotices(notices)
    const [a, b] = await txs()
    await repo.reviewTransaction(b!.id, { accountId: bank })
    const card = await repo.saveAccount({ kind: 'card', name: 'Olive クレジット' })
    await repo.ingestNotices(notices)
    await repo.ingestNotices(notices)
    expect((await txs()).map((t) => [t.id, t.accountId])).toEqual([[a!.id, card], [b!.id, bank]])
  })

  it('何日も後に気付いたチャージも、カードの明細と 1 件にまとめる', async () => {
    const card = await repo.saveAccount({ kind: 'card', name: 'テストカード' })
    await repo.ingestNotices([enter(500, at(9)), enter(8500, at(9, 0, 20))])
    const statement = {
      rows: ['2027-02-10', '2027-02-11'].map((date) => ({ date, description: 'モバイルSuica', direction: 'out' as const, amount: 4000, balance: null })), unreadable: 0,
    }
    const format = { headerKey: 'k', columns: { date: 0, description: 1, out: 2, in: null, signed: null, balance: null } }
    expect(await repo.importStatement(card, statement, format, '2027-02-28')).toMatchObject({ transfers: 2, accepted: 0 })
    expect(await charges()).toEqual([[4000, card], [4000, card]])
    expect(await txs()).toEqual([])
    expect(await balance()).toBe(8500)
  })

  it('同じ金額の別の支払いとまとめない', async () => {
    await repo.ingestNotices([pay(500, 1000, at(9)), vpass(500, 'テストマート', at(10)), vpass(600, 'テストマート', at(11)), pay(600, 400, at(12))])
    expect((await txs()).map((t) => t.amount).sort()).toEqual([500, 500, 600, 600])
  })

  it('チャージした日に戻した後は、乗車を記録しない', async () => {
    await repo.ingestNotices([enter(1000, at(9))])
    await repo.saveAccount({ id, kind: 'emoney', name: 'モバイル Suica', countOnCharge: true })
    await repo.ingestNotices([pay(200, 800, at(9, 30))])
    expect(await txs()).toEqual([])
    expect((await db.accounts.get(id))?.countOnCharge).toBe(true)
  })

  it('Suica が未登録なら追加し、削除した後は作り直さない', async () => {
    await repo.deleteAccount(id)
    await repo.ingestNotices([enter(1000, at(9)), pay(200, 800, at(9, 30))])
    const made = (await db.accounts.toArray()).find((a) => a.name === 'Suica')!
    expect((await txs())[0]?.accountId).toBe(made.id)
    await db.accounts.update(made.id, { deletedAt: 1 })
    await repo.ingestNotices([pay(100, 700, at(10))])
    expect((await db.accounts.toArray()).filter((a) => a.name === 'Suica')).toHaveLength(1)
    expect(await txs()).toHaveLength(2)
  })
})
