// Pure core for the Map tab's opened card (#5895): which questions a tapped node shows, which node
// is open after a re-read, when the panel closes after an answer, and the line saying what a tap posts.
// No refs, no $fetch, no auto-imports, relative imports only, so it unit-tests.
import { cardView, type InboxCard } from './inbox-core'

/** The part of a map node the opened card reads: the ids of its waiting inbox cards. */
interface HasCards { cards: readonly string[] }

/** The inbox cards for a node, in the order of `node.cards`; ids not in the list are left out. */
export function openCards<T extends InboxCard>(node: HasCards, list: readonly T[]): T[] {
  return node.cards
    .map(id => list.find(c => c.id === id))
    .filter((c): c is T => c !== undefined)
}

/** The node with this id in the current layout, or `null` when none is open or it is gone. */
export function openNode<N extends { id: string }>(openId: string | null, nodes: readonly N[]): N | null {
  if (openId === null) return null
  return nodes.find(n => n.id === openId) ?? null
}

/** True only when the panel showed questions before and shows none after: the last one was answered. */
export function closesAfterAnswer(node: HasCards, before: readonly InboxCard[], after: readonly InboxCard[]): boolean {
  return openCards(node, before).length > 0 && openCards(node, after).length === 0
}

/** One plain line saying what a tap on this card posts, or `null` for a card with no answer buttons. */
export function tapLine(card: InboxCard): string | null {
  const n = card.sourceNumber
  switch (cardView(card)) {
    case 'review':
    case 'edit':
      return `Ok posts “ok” on #${n} on GitHub, as you. Not ok posts “not ok:” with your note.`
    case 'delivery':
      return `Works posts “ok” on epic #${n}. Not ok posts your note.`
    case 'quiz':
      return `Your answers are posted on #${n}.`
    default:
      return null
  }
}
