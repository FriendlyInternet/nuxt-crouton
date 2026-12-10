// Pick ONE app's Resend webhook signing secret out of the repo-level bundle (#3554).
//
// Resend signs each webhook endpoint with its OWN `whsec_…`, so the shared WORKER_SECRETS_JSON
// (identical for every app) can't carry it. RESEND_WEBHOOK_SECRETS_JSON = { "<app>": "whsec_…" }.
// The rule: an app's Worker only ever gets its own entry — never another app's, never a fallback.
// A missing/broken bundle never fails a deploy: it returns null (delivery callbacks stay off).
// Warnings never include the raw input, because the raw input holds the secrets.
import { fileURLToPath } from 'node:url'

/**
 * @param {string | undefined | null} json  RESEND_WEBHOOK_SECRETS_JSON
 * @param {string} app                      the app being deployed
 * @param {(m: string) => void} [warn]
 * @returns {string | null}
 */
export function pickWebhookSecret(json, app, warn = m => console.warn(m)) {
  if (typeof json !== 'string' || json.trim() === '') return null
  let parsed
  try {
    parsed = JSON.parse(json)
  }
  catch {
    warn('RESEND_WEBHOOK_SECRETS_JSON is not valid JSON — skipping webhook secret')
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    warn('RESEND_WEBHOOK_SECRETS_JSON is not a JSON object keyed by app name — skipping webhook secret')
    return null
  }
  if (typeof app !== 'string' || app === '' || !Object.hasOwn(parsed, app)) return null
  const value = parsed[app]
  if (typeof value !== 'string' || value === '') return null
  return value
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = process.argv[2]
  if (!app) {
    console.error('usage: webhook-secret.mjs <app>  (RESEND_WEBHOOK_SECRETS_JSON in env; prints that app\'s secret or nothing)')
    process.exit(2)
  }
  const value = pickWebhookSecret(
    process.env.RESEND_WEBHOOK_SECRETS_JSON,
    app,
    m => process.stderr.write(`::warning::${m}\n`),
  )
  if (value) process.stdout.write(value)
  process.exit(0)
}
