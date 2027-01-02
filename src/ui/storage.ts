/** ブラウザにストレージの永続化を要求する (iOS のホーム画面アプリ以外での削除対策) */
export const requestPersistentStorage = async (): Promise<boolean> => {
  if (!navigator.storage?.persist) return false
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}
