/**
 * Local type augmentation for the crouton:operation Nitro hook.
 *
 * The canonical declaration lives in @fyit/crouton (crouton-hooks.d.ts).
 * This file ensures the hook is recognised during standalone type-checking
 * of the crouton-auth package, which does not depend on @fyit/crouton directly.
 */

/** The crouton-auth server hooks, declared once and attached to both Nitro engines below. */
export interface CroutonAuthServerHooks {
  'crouton:operation': (payload: {
    type: string
    source: string
    teamId?: string
    userId?: string
    correlationId?: string
    metadata?: Record<string, any>
    timestamp?: number
  }) => void | Promise<void>

  'crouton:auth:email': (payload: CroutonAuthEmailPayload) => void | Promise<void>

  'crouton:auth:email:result': (payload: CroutonAuthEmailResultPayload) => void | Promise<void>

  /** Provider delivery confirmation, already translated into our own states (#3419). */
  'crouton:email:delivery': (payload: { providerId: string, to?: string, state: 'delivered' | 'bounced' | 'delayed' | 'complained', detail?: string }) => void | Promise<void>

  'crouton:scoped-access:before-redeem': (payload: ScopedAccessBeforeRedeemPayload) => void | Promise<void>
}

// Nitro v2 (nitropack)
declare module 'nitropack' {
  interface NitroRuntimeHooks extends CroutonAuthServerHooks {}
}

// Nitro v3 (nitro)
declare module 'nitro/types' {
  interface NitroRuntimeHooks extends CroutonAuthServerHooks {}
}

/**
 * Payload for the crouton:scoped-access:before-redeem Nitro hook.
 *
 * Fired by the generic redeem endpoint before verifyAndRedeemGrant so domain
 * packages can lazily sync their source credential into the grant (e.g.
 * crouton-sales syncs salesEvents.helperPin into the event grant). Handlers
 * must trim synced secrets and pass skipWhenLocked to upsertScopedGrant.
 * The presented secret is deliberately NOT in the payload.
 */
export interface ScopedAccessBeforeRedeemPayload {
  organizationId: string
  resourceType: string
  resourceId: string
  credentialType: string
}

/**
 * Payload for the crouton:auth:email:result Nitro hook.
 *
 * Emitted by the email sender (crouton-email) AFTER an actual send attempt, so
 * the crouton-auth email logger can update the row it logged as `pending` to
 * the true outcome (`sent` / `failed`). When no sender is installed the hook
 * never fires and the row stays `pending` — an honest "never confirmed" signal
 * rather than a false `sent`.
 */
export interface CroutonAuthEmailResultPayload {
  to: string
  type: 'verification' | 'password-reset' | 'invitation' | 'magic-link'
  ok: boolean
  error?: string
  /** Provider message id of the sent email, stored so delivery events can match by id (#3419). */
  providerId?: string
}

export type CroutonAuthEmailPayload = {
  /** H3 event for Cloudflare Workers runtime config access. Optional for backwards compat. */
  _event?: import('h3').H3Event
} & (
  | { type: 'verification', to: string, url: string, userName?: string }
  | { type: 'password-reset', to: string, url: string, userName?: string }
  | { type: 'invitation', to: string, invitationId: string, organizationId?: string, organizationName: string, inviterName: string, inviterEmail: string, role: string, expiresAt: Date }
  | { type: 'magic-link', to: string, url: string }
)

/** Once-per-process log flags set by the auth/team init plugins (#4728). */
declare global {
  var __croutonAuthPluginLogged: boolean | undefined
  var __croutonTeamPluginLogged: boolean | undefined
}

export {}
