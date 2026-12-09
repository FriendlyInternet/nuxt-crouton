// Pure helper for the ticket list on an epic's ready card (#5007). The sync puts
// `payload.children = { total, items: [{ number, title }] }` (at most five items) on the card when the
// epic PR body's `**Children (N):**` list was readable; this turns it into a heading, one line per
// ticket and an "and N more" line. No auto-imports, so it unit-tests in plain Node.
import type { InboxCard } from './inbox-core'

export interface ChildrenLines {
  heading: string
  items: string[]
  more: string | null
}

export function childrenLines(card: InboxCard): ChildrenLines | null {
  const ch = card.payload?.children as Record<string, unknown> | null | undefined
  if (!ch || typeof ch !== 'object' || !Array.isArray(ch.items)) return null
  const items = (ch.items as unknown[])
    .filter((x): x is { number: number, title: string } =>
      !!x && typeof x === 'object' && typeof (x as any).number === 'number' && typeof (x as any).title === 'string')
    .map(x => `#${x.number} ${x.title}`)
  if (!items.length) return null
  const total = typeof ch.total === 'number' && Number.isInteger(ch.total) && ch.total >= items.length ? ch.total : items.length
  const rest = total - items.length
  return {
    heading: `${total} ${total === 1 ? 'ticket' : 'tickets'} in this epic`,
    items,
    more: rest > 0 ? `and ${rest} more` : null
  }
}
