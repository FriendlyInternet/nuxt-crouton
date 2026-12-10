// A CI job reports it is waiting for GitHub's rate limit (#4909). Signed `x-hub-signature-256` with
// deriveWaitKey(GITHUB_WEBHOOK_SECRET); rules in server/utils/gh-wait-core.ts. No session (CI sends no
// cookie), never calls GitHub. Bad/missing signature → 401, bad fields → 400, nothing stored; else 204.
import { parseWaitReport } from '../utils/gh-wait-core'

export default defineEventHandler(async (event) => {
  const raw = (await readRawBody(event, 'utf8')) ?? ''
  const env = (event.context as { cloudflare?: { env?: Record<string, unknown> } }).cloudflare?.env
  const secret = String(env?.GITHUB_WEBHOOK_SECRET || process.env.GITHUB_WEBHOOK_SECRET || '')
  const { data, error, status } = parseWaitReport(raw, getRequestHeader(event, 'x-hub-signature-256'), secret, Date.now())
  if (!data) {
    setResponseStatus(event, status)
    return { error }
  }
  await useStorage('kv').setItem(data.key, data.value, { ttl: data.ttlSec })
  setResponseStatus(event, 204)
  return null
})
