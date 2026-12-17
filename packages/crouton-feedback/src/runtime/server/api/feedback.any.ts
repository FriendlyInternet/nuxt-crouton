/**
 * /api/_feedback with any method other than POST → 405 (#5409).
 *
 * The note route is mounted for POST only, and a method-bound route answers 404 to
 * any other method — so a GET smoke could not tell "route mounted" from "route
 * missing". This fallback sits beside the POST handler on the same path (the POST
 * handler still wins for POST) and answers 405, the same way crouton-email's
 * `/api/webhooks/resend` does.
 */
import { defineEventHandler, createError } from 'h3'

export default defineEventHandler(() => {
  throw createError({ statusCode: 405, statusMessage: 'Method Not Allowed' })
})
