/**
 * Augment NitroRuntimeHooks with crouton:operation for standalone typecheck.
 *
 * The canonical declaration lives in crouton-core/crouton-hooks.d.ts.
 * This file makes the hook type available when typechecking crouton-bookings
 * in isolation (i.e. without crouton-core loaded as a Nuxt layer), because
 * tsconfig.server.json includes `../server/**\/*` but not the package types/.
 */
import type { H3Event } from 'h3'

declare module 'nitropack' {
  interface NitroRuntimeHooks {
    'crouton:operation': (payload: {
      type: string
      source: string
      teamId?: string
      userId?: string
      correlationId?: string
      metadata?: Record<string, any>
      timestamp?: number
    }) => void | Promise<void>
    /** Record one Activité row (listener in crouton-events). Canonical type: CroutonActivityEvent in crouton-core/crouton-hooks.d.ts — keep this identical to it. */
    'crouton:activity': (payload: {
      event?: H3Event
      teamId: string
      operation: 'create' | 'update' | 'delete'
      collection: string
      itemId: string
      before?: Record<string, unknown> | null
      after?: Record<string, unknown> | null
      actor?: { userId?: string, name?: string }
      source?: string
      metadata?: Record<string, unknown>
    }) => void | Promise<void>
  }
}

export {}
