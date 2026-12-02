// Pure helper for the "run by" badge every inbox card shows (#4019, #4687). The sync puts
// `payload.claim = { chat, name }` on a card whose ticket (or parent epic) a chat claimed
// (server/utils/claim-core.ts); this turns it into the badge text. No auto-imports, so it unit-tests.
import type { InboxCard } from './inbox-core'

// A copy of `COLORS` in scripts/lib/chat-color.mjs, same order — the Worker cannot import
// `scripts/` (same reason as server/utils/claim-core.ts). Keep in step; a test checks parity.
export const CHAT_COLORS = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'mint', 'teal', 'cyan', 'sky',
  'blue', 'navy', 'indigo', 'violet', 'purple', 'pink', 'rose', 'coral', 'brown', 'grey',
] as const

/** The badge text on a card no chat has claimed. */
export const NOBODY_BADGE = 'run by: nobody'

/**
 * `"run by: <color>"` when the claim's name is one of the 20 chat colors (trimmed, lower-cased);
 * else `"run by: <chat>"` when the claim has a hex chat id (any length); else `NOBODY_BADGE`.
 */
export function claimBadge(card: Pick<InboxCard, 'payload'>): string {
  const claim = card.payload?.claim as { chat?: unknown, name?: unknown } | null | undefined
  if (claim && typeof claim === 'object') {
    const name = typeof claim.name === 'string' ? claim.name.trim().toLowerCase() : ''
    if ((CHAT_COLORS as readonly string[]).includes(name)) return `run by: ${name}`
    const chat = typeof claim.chat === 'string' ? claim.chat.toLowerCase() : ''
    if (/^[0-9a-f]+$/.test(chat)) return `run by: ${chat}`
  }
  return NOBODY_BADGE
}
