/// <reference path="../crouton-hooks.d.ts" />
// nitropack/runtime, not nuxt/server: only this one reads the Worker env binding (NUXT_EMAIL_*) when passed the event
import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'
// h3's getRequestURL honours x-forwarded-proto; nuxt/server's does not by default
import { getRequestURL } from 'h3'
import {
  sendVerificationLink,
  sendPasswordReset,
  sendTeamInvite,
  sendMagicLink
} from '../utils/senders'
import { getEmailBrandConfig } from '../utils/template-renderer'
import { resolveEmailOverrides } from '../utils/resolve-email-settings'
import type { EmailTemplateType } from '../utils/resolve-email-settings'
import type { SendEmailResult } from '../../types'

/**
 * Resolve a team/organization brand name from the URL in the email payload.
 * Returns undefined on any failure so callers fall back to the config default.
 */
async function resolveBrandName(url: string): Promise<string | undefined> {
  try {
    const host = new URL(url).host
    // resolveTeamBrandFromHost is auto-imported from crouton-auth server utils
    return await resolveTeamBrandFromHost(host)
  }
  catch {
    return undefined
  }
}

/**
 * Resolve team email template overrides for a given email type and recipient.
 * Returns undefined on any failure so callers fall back to defaults.
 */
async function getOverrides(emailType: EmailTemplateType, context: {
  userEmail?: string
  organizationName?: string
}) {
  try {
    return await resolveEmailOverrides(emailType, context)
  }
  catch {
    return undefined
  }
}

/**
 * Nitro plugin that listens for crouton:auth:email hooks emitted by crouton-auth
 * and dispatches to the appropriate email sender.
 *
 * Apps without crouton-email simply never register this listener — hooks fire
 * with no handler, which is a silent no-op.
 */
export default defineNitroPlugin((nitroApp) => {
  console.log('[crouton-email] 🔌 auth-email-listener plugin registered')
  // Same flag crouton-auth uses; invitee data is never logged either way (#3143).
  const debug = (useRuntimeConfig().public?.crouton?.auth as { debug?: boolean } | undefined)?.debug ?? false
  nitroApp.hooks.hook('crouton:auth:email', async (payload) => {
    if (debug) console.log(`[crouton-email] 📨 Hook received: type=${payload.type}`)
    let sendResult: SendEmailResult | undefined
    let caughtError: string | undefined
    try {
      switch (payload.type) {
        case 'verification': {
          const [brandName, overrides] = await Promise.all([
            resolveBrandName(payload.url),
            getOverrides('verification', { userEmail: payload.to })
          ])
          sendResult = await sendVerificationLink({
            to: payload.to,
            link: payload.url,
            name: payload.userName,
            ...(brandName && { brandName }),
            ...(overrides && { overrides })
          }, payload._event)
          break
        }

        case 'password-reset': {
          const [brandName, overrides] = await Promise.all([
            resolveBrandName(payload.url),
            getOverrides('password-reset', { userEmail: payload.to })
          ])
          sendResult = await sendPasswordReset({
            to: payload.to,
            link: payload.url,
            name: payload.userName,
            ...(brandName && { brandName }),
            ...(overrides && { overrides })
          }, payload._event)
          break
        }

        case 'invitation': {
          const brand = getEmailBrandConfig()
          const runtimeConfig = payload._event ? useRuntimeConfig(payload._event) : useRuntimeConfig()
          // Prefer the ACTUAL request origin — the Cloudflare custom domain the
          // invite was triggered from (staging vs prod vs preview) — so the link
          // is correct per-env with no manually-set BETTER_AUTH_URL. Fall back to
          // env / config / brand for headless contexts with no request.
          let requestOrigin: string | undefined
          try {
            if (payload._event) requestOrigin = getRequestURL(payload._event).origin
          }
          catch {}
          const actionBaseUrl = requestOrigin
            || process.env.BETTER_AUTH_URL
            || (runtimeConfig as any).auth?.baseUrl
            || brand.appUrl
          const acceptLink = `${actionBaseUrl}/auth/accept-invitation/${payload.invitationId}`
          if (debug) {
            console.log(`[crouton-email] 🔗 Invitation accept link: ${actionBaseUrl}/auth/accept-invitation/…`)
            console.log(`[crouton-email] 🔍 origin=${requestOrigin}, BETTER_AUTH_URL=${process.env.BETTER_AUTH_URL}, auth.baseUrl=${(runtimeConfig as any).auth?.baseUrl}, brand.appUrl=${brand.appUrl}`)
          }
          const overrides = await getOverrides('team-invite', {
            organizationName: payload.organizationName
          })
          console.log(`[crouton-email] 📋 Overrides resolved:`, overrides ? 'yes' : 'none')
          sendResult = await sendTeamInvite({
            to: payload.to,
            link: acceptLink,
            inviterName: payload.inviterName,
            teamName: payload.organizationName,
            role: payload.role,
            brandName: payload.organizationName,
            ...(overrides && { overrides })
          }, payload._event)
          console.log(`[crouton-email] 📬 sendTeamInvite result:`, JSON.stringify(sendResult))
          break
        }

        case 'magic-link': {
          const [brandName, overrides] = await Promise.all([
            resolveBrandName(payload.url),
            getOverrides('magic-link', { userEmail: payload.to })
          ])
          sendResult = await sendMagicLink({
            to: payload.to,
            link: payload.url,
            ...(brandName && { brandName }),
            ...(overrides && { overrides })
          }, payload._event)
          break
        }
      }
    }
    catch (err) {
      // Email failure must never break auth flow
      caughtError = err instanceof Error ? err.message : String(err)
      console.error(`[crouton-email] Failed to send ${payload.type} email to ${payload.to}:`, err)
    }
    finally {
      // Report the real outcome so crouton-auth's logger can flip the row it
      // logged as `pending` to `sent` / `failed` (issue #1542). Best-effort —
      // a hook failure must never break the auth flow.
      const ok = sendResult?.success === true
      try {
        await nitroApp.hooks.callHook('crouton:auth:email:result', {
          to: payload.to,
          type: payload.type,
          ok,
          providerId: ok ? sendResult?.id : undefined,
          error: ok ? undefined : (caughtError ?? sendResult?.error ?? 'send failed')
        })
      }
      catch (hookErr) {
        console.error('[crouton-email] Failed to emit email result hook:', hookErr)
      }
    }
  })
})
