import { formatDay } from '../domain/cards'
import { addPreparedMethods, useBundledFaces } from './bundledFaces'
import { faceProps, missingMethods } from './faces'
import { useAccounts } from './hooks'
import { act } from './toast'

/** 用意した支払い方法を、券面と引き落とし日を付けてまとめて追加する。追加し終えたら何も出さない */
export function PreparedMethods({ onAdd }: { onAdd?: () => void }) {
  const faces = useBundledFaces()
  const missing = missingMethods(faces, useAccounts())
  if (missing.length === 0) return null
  return (
    <div className="tile prepared">
      <h3>用意したカード</h3>
      <ul>
        {missing.map((m) => (
          <li key={m.id}>
            <i style={faceProps(m).style} />
            <span><b>{m.name}</b><small>{m.card?.closingDay && m.card.paymentDay ? `${formatDay(m.card.closingDay)}締め、${m.card.paymentMonthOffset === 0 ? '同じ月' : m.card.paymentMonthOffset === 1 ? '翌月' : '翌々月'} ${formatDay(m.card.paymentDay)}払い` : m.kind === 'emoney' ? '残高から支払い' : '使った日に引き落とし'}</small></span>
          </li>
        ))}
      </ul>
      <button type="button" className="go" onClick={() => { onAdd?.(); void act(`${missing.length} 件を追加しました`, () => addPreparedMethods(faces)) }}>{missing.length} 件をまとめて追加する</button>
    </div>
  )
}
