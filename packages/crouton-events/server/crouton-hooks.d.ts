/**
 * Local type augmentation for the crouton:operation Nitro hook.
 *
 * The canonical declaration lives in @fyit/crouton (crouton-hooks.d.ts).
 * This file ensures the hook is recognised during standalone type-checking
 * of the crouton-events package.
 */

import type { H3Event } from 'h3'
import type { RecordActivityInput } from './utils/record-activity'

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
    /** Record one Activité row from server code (see server/utils/record-activity.ts). */
    'crouton:activity': (payload: { event?: H3Event } & RecordActivityInput) => void | Promise<void>
  }
}

export {}
