/**
 * Local type augmentation for the crouton:operation Nitro hook.
 *
 * The canonical declaration lives in @fyit/crouton (crouton-hooks.d.ts).
 * This file ensures the hook is recognised during standalone type-checking
 * of the crouton-events package.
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
    /** Record one Activité row from server code (see server/utils/record-activity.ts). Canonical type: CroutonActivityEvent in crouton-core/crouton-hooks.d.ts — keep this identical to it. */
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
