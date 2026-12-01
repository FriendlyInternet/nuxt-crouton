/**
 * Declares the crouton:activity Nitro hook for consuming apps.
 *
 * The listener lives in crouton-events (same signature, which must match exactly).
 * A package-root .d.ts is what the app's typecheck picks up from a layer — the copy under
 * server/ is only seen when typechecking this package alone — so without this file an
 * app that extends crouton-bookings fails with TS2345 on callHook('crouton:activity') (#4690).
 */
import type { H3Event } from 'h3'

declare module 'nitropack' {
  interface NitroRuntimeHooks {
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
    }) => void | Promise<void>
  }
}

export {}
