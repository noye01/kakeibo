import { describe, expect, it } from 'vitest'
import { matchCard } from '../src/domain/accounts'
import type { Account, AccountKind } from '../src/domain/types'

const account = (id: string, kind: AccountKind, name: string): Account => ({ id, kind, name, format: null, lastImportedOn: null, updatedAt: 1, deletedAt: null })
const both = [account('credit', 'card', 'Olive クレジット'), account('debit', 'debit', 'Olive デビット'), account('gold', 'card', '三井住友シルバー'), account('bank', 'bank', '三井住友銀行')]

describe('matchCard', () => {
  it.each([
    ['Ｏｌｉｖｅ シルバー／クレジット', 'credit'],
    ['Ｏｌｉｖｅ／クレジット', 'credit'],
    ['Ｏｌｉｖｅ シルバー／デビット', 'debit'],
    ['Ｏｌｉｖｅ シルバー', undefined],
    ['Ｏｌｉｖｅ シルバー／ポイント払い', undefined],
    ['三井住友カード シルバー（ＮＬ）', 'gold'],
    ['三井住友シルバーＶＩＳＡ（ＮＬ）', 'gold'],
    ['シルバーＶＩＳＡ（ＮＬ）', 'gold'],
    ['三井住友カード プラチナ', undefined],
  ])('%s', (name, id) => expect(matchCard(name, both)).toBe(id))

  it('同じ名前が 2 つあるときは決めず、対応付けたカードがその中にあれば使う', () => {
    const twin = [...both, account('credit2', 'card', 'Olive')]
    expect(matchCard('Ｏｌｉｖｅ／クレジット', twin)).toBeUndefined()
    expect(matchCard('Ｏｌｉｖｅ／クレジット', twin, 'credit2')).toBe('credit2')
  })
  it('ほかの会社のカードや、対応付けた別の種類のカードにしない', () => {
    expect(matchCard('シルバーＶＩＳＡ（ＮＬ）', [account('x', 'card', 'ほかのシルバー')])).toBeUndefined()
    expect(matchCard('Ｏｌｉｖｅ／デビット', [both[0]!, both[2]!], 'gold')).toBeUndefined()
  })
  it('券種の書かれていない Olive のデビットは、1 枚だけならそれにする', () => {
    expect(matchCard('Olive/デビット', [account('d', 'debit', '三井住友オリーブ シルバー'), both[0]!])).toBe('d')
    expect(matchCard('Olive/デビット', [account('d', 'debit', 'オリーブ シルバー'), account('e', 'debit', 'Olive ブロンズ')])).toBeUndefined()
  })
  it('使い終えたカードは選ばない', () => {
    expect(matchCard('Ｏｌｉｖｅ／クレジット', [{ ...both[0]!, deletedAt: 1 }])).toBeUndefined()
  })
})
