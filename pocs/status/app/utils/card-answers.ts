// Pure core for answering a card, wherever it is shown (#5880): the inbox today, the map next.
// Rule: a card is drawn and answered by the same code everywhere. Whoever shows it owns the list
// of cards; an answered card leaves that list, a failed answer leaves it in.
// No refs, no $fetch, no auto-imports, relative imports only, so it unit-tests.
import { sendDelivery } from './delivery-core'
import { cardView, errorText, submitAnswer, type InboxCard, type SendAnswer } from './inbox-core'

/** The caller's list of cards. */
export interface CardList {
  get: () => InboxCard[]
  set: (cards: InboxCard[]) => void
}

/** The caller's POST to `/api/cards/<id>/answer`. Throws on a non-2xx (as `$fetch` does). */
export type PostAnswer = (cardId: string, body: Record<string, unknown>) => Promise<unknown>

export type VerdictSend = (verdict: 'ok' | 'not-ok', note: string) => Promise<{ error: string | null }>
export type QuizSend = (answer: string) => Promise<{ error: string | null }>

const verdictSend = (cardId: string, list: CardList, send: SendAnswer): VerdictSend => async (verdict, note) => {
  const res = await submitAnswer({ cards: list.get(), cardId, input: { verdict, note }, send })
  list.set(res.cards)
  return { error: res.error }
}

/**
 * The `send` function for this card's view, or `undefined` for a view that has none (issue,
 * placeholder). edit/review post the verdict; a delivery card's "Works" (ReplyButtons' ok) is sent
 * as `works`; a quiz card sends its `1B 2A 3C` line.
 */
export function cardSendFor(card: InboxCard, list: CardList, post: PostAnswer): VerdictSend | QuizSend | undefined {
  const cardId = card.id
  const view = cardView(card)
  if (view === 'edit' || view === 'review') {
    return verdictSend(cardId, list, async (id, body) => {
      try {
        await post(id, body)
        return { status: 200, error: null }
      } catch (e: any) {
        return { status: e?.statusCode ?? 500, error: e?.data?.statusMessage ?? e?.statusMessage ?? null }
      }
    })
  }
  if (view === 'delivery') {
    return verdictSend(cardId, list, (id, body) =>
      sendDelivery({ cardId: id, verdict: body.verdict === 'ok' ? 'works' : 'not-ok', note: body.note }))
  }
  if (view === 'quiz') {
    const quiz: QuizSend = async (answer) => {
      try {
        await post(cardId, { answer })
        list.set(list.get().filter(x => x.id !== cardId))
        return { error: null }
      } catch (e) {
        return { error: errorText(e, 'Could not send.') }
      }
    }
    return quiz
  }
  return undefined
}
