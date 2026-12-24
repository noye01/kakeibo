import { isCategory, isInboxItem, isMerchantRule, isRecurringRule, isTransaction } from '../src/domain/backup'
import type { SyncChange, SyncKind } from '../src/domain/sync'

const guards: Record<SyncKind, (v: unknown) => boolean> = {
  transactions: isTransaction,
  categories: isCategory,
  recurringRules: isRecurringRule,
  inboxItems: isInboxItem,
  merchantRules: isMerchantRule,
}

export const isSyncChange = (v: unknown): v is SyncChange => {
  if (typeof v !== 'object' || v === null) return false
  const { kind, record } = v as { kind?: unknown; record?: unknown }
  return typeof kind === 'string' && Object.hasOwn(guards, kind) && guards[kind as SyncKind](record)
}
