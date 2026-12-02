/// <reference path="../crouton-hooks.d.ts" />
/**
 * Nitro plugin that logs all auth emails to the database.
 *
 * Hooks into crouton:auth:email and persists a log entry for every email
 * dispatched through the auth system. Runs independently of crouton-email.
 */
import { and, desc, eq, inArray } from 'drizzle-orm'
import { useDB, tables } from '../utils/database'

interface AuthEmailPayload {
  type: 'verification' | 'password-reset' | 'invitation' | 'magic-link'
  to: string
  url?: string
  userName?: string
  inviterName?: string
  organizationName?: string
  role?: string
  invitationId?: string
  /** The team an invitation belongs to; the team email log scopes on it (#3546). */
  organizationId?: string
  inviterEmail?: string
  expiresAt?: Date
}

/** Which optional payload fields each email type logs as metadata. */
const METADATA_FIELDS: Record<AuthEmailPayload['type'], Array<'userName' | 'inviterName' | 'organizationName' | 'role'>> = {
  'verification': ['userName'],
  'password-reset': ['userName'],
  'invitation': ['inviterName', 'organizationName', 'role'],
  'magic-link': []
}

function extractMetadata(payload: AuthEmailPayload): Record<string, string> {
  const meta: Record<string, string> = {}
  for (const key of METADATA_FIELDS[payload.type] ?? []) {
    const value = payload[key]
    if (value) meta[key] = value
  }
  return meta
}

export default defineNitroPlugin((nitroApp) => {
  // Log the ATTEMPT as `pending`. The actual send happens in a separate hook
  // handler (crouton-email); it reports back via crouton:auth:email:result,
  // which flips this row to `sent` / `failed`. If no sender is installed the
  // hook never fires and the row stays `pending` — an honest "never confirmed"
  // signal instead of a false `sent` (issue #1542).
  nitroApp.hooks.hook('crouton:auth:email', async (payload) => {
    const logId = crypto.randomUUID()

    try {
      const db = useDB()

      await db.insert(tables.authEmailLog).values({
        id: logId,
        // Only invitations belong to a team; the rest stay null (#3546)
        organizationId: payload.type === 'invitation' ? payload.organizationId ?? null : null,
        emailType: payload.type,
        recipientEmail: payload.to,
        status: 'pending',
        metadata: Object.keys(extractMetadata(payload)).length > 0
          ? extractMetadata(payload)
          : null,
        createdAt: new Date()
      })
    }
    catch (err) {
      // Logging must never break the auth/email flow
      console.error('[crouton-auth] Failed to log email:', err)
    }
  })

  // Reconcile the logged attempt with the real send outcome. Matches the most
  // recent still-`pending` row for this recipient + type (auth emails to the
  // same recipient/type in the same instant are effectively unique). A miss
  // (e.g. the result arrived before the insert) safely leaves the row
  // `pending` rather than fabricating a status.
  nitroApp.hooks.hook('crouton:auth:email:result', async ({ to, type, ok, error, providerId }) => {
    try {
      const db = useDB()

      const [row] = await db
        .select({ id: tables.authEmailLog.id })
        .from(tables.authEmailLog)
        .where(and(
          eq(tables.authEmailLog.recipientEmail, to),
          eq(tables.authEmailLog.emailType, type),
          eq(tables.authEmailLog.status, 'pending')
        ))
        .orderBy(desc(tables.authEmailLog.createdAt))
        .limit(1)

      if (!row) return

      await db
        .update(tables.authEmailLog)
        .set({
          status: ok ? 'sent' : 'failed',
          sentAt: ok ? new Date() : null,
          ...(ok && providerId ? { providerId } : {}),
          error: ok ? null : (error ?? 'send failed')
        })
        .where(eq(tables.authEmailLog.id, row.id))
    }
    catch (err) {
      console.error('[crouton-auth] Failed to reconcile email log:', err)
    }
  })

  // Provider delivery confirmation (#3419): matched by the provider's message
  // id ONLY — never by recipient address, which could put one team's result on
  // another team's row. Unknown id → no update.
  // `delivered` never overwrites a worse state that arrived first (bounce is final).
  nitroApp.hooks.hook('crouton:email:delivery', async ({ providerId, state, detail }) => {
    if (!providerId) return
    try {
      const db = useDB()
      await db
        .update(tables.authEmailLog)
        .set({
          status: state,
          ...(state === 'bounced' || state === 'complained' ? { error: detail ?? state } : {})
        })
        .where(and(
          eq(tables.authEmailLog.providerId, providerId),
          inArray(tables.authEmailLog.status, state === 'delivered' ? ['sent', 'delayed'] : ['sent', 'delayed', 'delivered'])
        ))
    }
    catch (err) {
      console.error('[crouton-auth] Failed to apply email delivery event:', err)
    }
  })
})
