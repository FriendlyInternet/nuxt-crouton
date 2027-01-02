/**
 * POST /api/webhooks/resend (any other method answers 405, so a GET smoke can tell
 * "route is mounted" from "route missing" — a method-suffixed route 404s on a wrong method)
 *
 * Resend delivery callbacks (#3419). Signature-verified, translated into our
 * own states, and handed to whoever keeps an email log via the
 * `crouton:email:delivery` hook (crouton-auth's logger updates its row).
 *
 * Config: runtimeConfig.email.resendWebhookSecret (NUXT_EMAIL_RESEND_WEBHOOK_SECRET, `whsec_…`).
 */
import type { H3Event } from 'h3'
import { createError, defineEventHandler, getRequestHeader, useServerHooks, type RequestEvent } from 'nuxt/server'
// nitropack/runtime, not nuxt/server: only this one reads the Worker env binding (NUXT_EMAIL_*) when passed the event
import { useRuntimeConfig } from 'nitropack/runtime'
import { translateResendEvent, verifyResendSignature } from '../../utils/delivery-events'

async function readVerifiedBody(event: RequestEvent, secret: string): Promise<unknown> {
  const raw = await event.req.text()
  const valid = raw && await verifyResendSignature(raw, {
    id: getRequestHeader(event, 'svix-id'),
    timestamp: getRequestHeader(event, 'svix-timestamp'),
    signature: getRequestHeader(event, 'svix-signature')
  }, secret)
  if (!valid) {
    throw createError({ status: 401, statusText: 'Invalid signature' })
  }
  try {
    return JSON.parse(raw)
  }
  catch {
    throw createError({ status: 400, statusText: 'Invalid JSON' })
  }
}

export default defineEventHandler(async (event) => {
  if (event.req.method !== 'POST') {
    throw createError({ status: 405, statusText: 'Method Not Allowed' })
  }

  const secret = (useRuntimeConfig(event as unknown as H3Event) as any).email?.resendWebhookSecret
  if (!secret) {
    throw createError({ status: 503, statusText: 'Resend webhook secret not configured' })
  }

  const delivery = translateResendEvent(await readVerifiedBody(event, secret))
  if (!delivery) return { ok: true, ignored: true }

  await useServerHooks().callHook('crouton:email:delivery', delivery)
  return { ok: true }
})
