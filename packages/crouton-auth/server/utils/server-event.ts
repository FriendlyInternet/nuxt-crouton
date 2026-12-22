/**
 * Server event type accepted by crouton-auth's server helpers.
 *
 * Endpoints may be written against h3's `H3Event` or Nuxt's own
 * `RequestEvent` from `nuxt/server`; both are accepted.
 */
import type { H3Event } from 'h3'
import type { RequestEvent } from 'nuxt/server'

export type ServerEvent = H3Event | RequestEvent

/**
 * Narrow a `ServerEvent` to `H3Event` for h3 utilities that only accept h3's type.
 */
export function asH3Event(event: ServerEvent): H3Event {
  return event as H3Event
}
