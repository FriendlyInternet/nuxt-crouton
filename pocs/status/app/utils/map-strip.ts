// Pure core for the map page's "Waits on you" strip (#6002): one pill per map node with an open question
// for the owner, plus one pill per open question that has no place on the map right now (a parked ticket
// while "Show parked" is off, an "other issue", a PR of no ticket on the board). Oldest question first.
// No refs, no $fetch, no auto-imports, relative imports only, so it unit-tests.
import type { InboxCard } from './inbox-core'

/** The part of a map node the strip reads (a `layout.nodes` entry). */
export interface StripNode {
  id: string
  data: { number: number, title: string, cards: readonly string[] }
}

export interface MapPill {
  key: string
  number: number
  title: string
  count: number
  /** The node the pill moves the map to, or null for a question with no place on the map. */
  nodeId: string | null
  cardIds: string[]
  /** The oldest `askedAt` among the pill's cards, in ms (`Infinity` when unreadable). */
  askedAt: number
}

/** A card's `askedAt` as ms since the epoch; an unreadable time counts as `Infinity` (sorts last). */
function askedMs(v: InboxCard['askedAt']): number {
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v))
  return Number.isFinite(ms) ? ms : Infinity
}

/** The strip's pills for the current map nodes and the page's waiting inbox cards. */
export function mapStrip(nodes: readonly StripNode[], inbox: readonly InboxCard[]): MapPill[] {
  const byId = new Map(inbox.map(c => [c.id, c]))
  const onMap = new Set<string>()
  const pills: MapPill[] = []
  for (const n of nodes) {
    const cards = n.data.cards.map(id => byId.get(id)).filter((c): c is InboxCard => c !== undefined)
    for (const id of n.data.cards) onMap.add(id)
    if (!cards.length) continue
    pills.push({
      key: `n${n.data.number}`,
      number: n.data.number,
      title: n.data.title,
      count: cards.length,
      nodeId: n.id,
      cardIds: cards.map(c => c.id),
      askedAt: Math.min(...cards.map(c => askedMs(c.askedAt)))
    })
  }
  for (const c of inbox) {
    if (onMap.has(c.id)) continue
    pills.push({ key: `c${c.id}`, number: c.sourceNumber, title: c.title, count: 1, nodeId: null, cardIds: [c.id], askedAt: askedMs(c.askedAt) })
  }
  // Array.prototype.sort is stable: ties keep nodes first, then loose cards, in input order.
  return pills.sort((a, b) => a.askedAt === b.askedAt ? 0 : a.askedAt < b.askedAt ? -1 : 1)
}

/** What a tap on the pill with this key does: move the map to `show`, or open the loose question `looseId`. */
export function pickPill(pills: readonly MapPill[], key: string): { looseId: string | null, show: number | null } {
  const p = pills.find(x => x.key === key)
  if (!p) return { looseId: null, show: null }
  if (p.nodeId !== null) return { looseId: null, show: p.number }
  return { looseId: p.cardIds[0] ?? null, show: null }
}

/** The strip's line when it has no pills: loading, the error, or "Nothing waits on you." (null with pills). */
export function stripEmptyLine(pillCount: number, pending: boolean, error: string | null | undefined): { text: string, error: boolean } | null {
  if (pillCount > 0) return null
  if (pending) return { text: 'Loading…', error: false }
  if (error) return { text: error, error: true }
  return { text: 'Nothing waits on you.', error: false }
}
