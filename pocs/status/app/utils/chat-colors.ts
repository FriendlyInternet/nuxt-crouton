// The one place a chat colour name becomes a real colour (#5749, Map tab). The names are
// `CHAT_COLORS` (claim-badge.ts); not every one is a Tailwind colour (mint, navy, coral, brown,
// grey), so each gets a hex value here. No auto-imports, so it unit-tests.
import { CHAT_COLORS } from './claim-badge'

export type ChatColorName = typeof CHAT_COLORS[number]

export const CHAT_COLOR_HEX: Record<ChatColorName, string> = {
  red: '#ef4444',
  orange: '#f97316',
  amber: '#f59e0b',
  yellow: '#eab308',
  lime: '#84cc16',
  green: '#22c55e',
  mint: '#34d399',
  teal: '#14b8a6',
  cyan: '#06b6d4',
  sky: '#0ea5e9',
  blue: '#3b82f6',
  navy: '#1e3a8a',
  indigo: '#6366f1',
  violet: '#8b5cf6',
  purple: '#a855f7',
  pink: '#ec4899',
  rose: '#f43f5e',
  coral: '#ff7f50',
  brown: '#92400e',
  grey: '#6b7280'
}

/** The hex colour of a chat name (trimmed, any case), or null for no chat / an unknown name. */
export function chatHex(name: string | null | undefined): string | null {
  const key = (name ?? '').trim().toLowerCase()
  return (CHAT_COLORS as readonly string[]).includes(key) ? CHAT_COLOR_HEX[key as ChatColorName] : null
}
