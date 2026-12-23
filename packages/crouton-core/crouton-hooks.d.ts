/**
 * Type declarations for Nuxt Crouton runtime hooks
 *
 * This module augments Nuxt's RuntimeNuxtHooks to add the crouton:mutation hook
 * used for tracking CRUD operations (audit logs, analytics, etc.)
 */

export interface CroutonMutationEvent {
  operation: 'create' | 'update' | 'delete' | 'move' | 'reorder'
  collection: string
  itemId?: string
  itemIds?: string[]
  data?: Record<string, unknown>
  updates?: Record<string, unknown>
  result?: unknown
  /** The item data before the mutation (for update operations, enables change tracking) */
  beforeData?: Record<string, unknown>
  /** Correlation ID for linking related operations and events */
  correlationId?: string
  /** Timestamp when the mutation was initiated */
  timestamp?: number
}

declare module '#app' {
  interface RuntimeNuxtHooks {
    'crouton:mutation': (payload: CroutonMutationEvent) => void | Promise<void>
  }
  interface PageMeta {
    /** The page draws its own `CroutonPageHeader`; a parent `CroutonTabsPanel` then draws no bar (#4749). */
    pageHeader?: boolean
  }
}

/**
 * Payload for the crouton:operation Nitro hook.
 *
 * Used for non-CRUD system events: auth lifecycle, email sends, AI calls,
 * webhook ingestion, etc. Call via useNitroApp().hooks.callHook('crouton:operation', payload)
 * from any server handler or Nitro plugin.
 *
 * Examples of type values:
 *   auth:login, auth:logout, auth:register
 *   auth:team:created, auth:team:member-added
 *   admin:user:banned, admin:impersonate:start
 *   email:sent, email:failed
 *   ai:translate, ai:chat
 *   asset:uploaded, asset:deleted
 *   booking:batch-created, webhook:received
 */
export interface CroutonOperationEvent {
  /** Dot-namespaced operation type, e.g. 'auth:login', 'email:sent' */
  type: string
  /** Package that emitted the event, e.g. 'crouton-auth', 'crouton-ai' */
  source: string
  teamId?: string
  userId?: string
  correlationId?: string
  /** Free-form metadata specific to the operation type */
  metadata?: Record<string, any>
  /** Milliseconds since epoch — defaults to Date.now() if omitted */
  timestamp?: number
}

/**
 * Payload for the crouton:activity Nitro hook — records one Activité row.
 * The listener lives in crouton-events (server/plugins/activity-listener.ts);
 * emitters include crouton-bookings. Call via
 * useNitroApp().hooks.callHook('crouton:activity', payload).
 *
 * crouton-bookings and crouton-events re-declare this hook for their standalone
 * server typecheck; those declarations must stay identical to this one.
 */
export interface CroutonActivityEvent {
  event?: import('h3').H3Event
  teamId: string
  operation: 'create' | 'update' | 'delete'
  collection: string
  itemId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  actor?: { userId?: string, name?: string }
  source?: string
  metadata?: Record<string, unknown>
}

/** The crouton server hooks, declared once and attached to both Nitro engines below. */
export interface CroutonServerHooks {
  'crouton:operation': (payload: CroutonOperationEvent) => void | Promise<void>
  'crouton:activity': (payload: CroutonActivityEvent) => void | Promise<void>
}

// Nitro v2 (nitropack)
declare module 'nitropack' {
  interface NitroRuntimeHooks extends CroutonServerHooks {}
}

// Nitro v3 (nitro)
declare module 'nitro/types' {
  interface NitroRuntimeHooks extends CroutonServerHooks {}
}

// Nuxt's `useServerHooks()` from `nuxt/server` (#5578) — what generated handlers call;
// it returns the same hooks object as useNitroApp().hooks. The activity event takes
// Nuxt's request event type, the one generated handlers receive.
declare module 'nuxt/schema' {
  interface NuxtServerHooks {
    'crouton:operation': CroutonServerHooks['crouton:operation']
    'crouton:activity': (payload: Omit<CroutonActivityEvent, 'event'> & { event?: import('nuxt/server').RequestEvent }) => void | Promise<void>
  }
}

declare module 'h3' {
  interface H3EventContext {
    correlationId?: string
  }
}

export {}
