/**
 * Type-only check (#5562): the team/permission helpers accept both h3's
 * `H3Event` and Nuxt's `RequestEvent` from `nuxt/server`.
 *
 * Picked up by the package typecheck (`.nuxt/tsconfig.app.json` includes
 * `tests/nuxt/**`). A failing check is a TS2344 error, not a runtime failure.
 */
import type { H3Event } from 'h3'
import type { RequestEvent } from 'nuxt/server'
import type { resolveTeamAndCheckMembership, getMembership } from '../../server/utils/team'
import type { requireCan, can } from '../../server/utils/permissions'

type Accepts<P, E> = [E] extends [P] ? true : false
type Expect<T extends true> = T
type AnyServerEvent = H3Event | RequestEvent

// covers: T1
export type Checks = [
  Expect<Accepts<Parameters<typeof resolveTeamAndCheckMembership>[0], AnyServerEvent>>,
  Expect<Accepts<Parameters<typeof getMembership>[0], AnyServerEvent>>,
  Expect<Accepts<Parameters<typeof requireCan>[0], AnyServerEvent>>,
  Expect<Accepts<NonNullable<Parameters<typeof can>[3]>, AnyServerEvent>>
]
