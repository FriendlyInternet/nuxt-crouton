// GET /api/status/logs?app=&key=pr<N>&level=&minutes= — a PR preview's browser-console entries, newest first,
// read live from Cloudflare's Workers Observability (owner-only, #4682). Stores nothing; the token never leaves
// the server, and Cloudflare's error text is passed on with the token scrubbed out.
import { buildLogsQuery, cfErrorText, mapLogsResponse, parseLogsParams, scrub, workerNameFor } from '../../utils/cf-logs-core'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const cfg = useRuntimeConfig(event)
  const account = String(cfg.cloudflareAccountId || '')
  const token = String(cfg.cloudflareLogsToken || '')
  if (!account || !token) return { data: null, error: 'Cloudflare logs token is not set on this Worker' }
  const p = parseLogsParams(getQuery(event))
  if (p.error !== null) throw createError({ statusCode: 400, statusMessage: p.error })
  const to = Date.now()
  const from = to - p.data.minutes * 60_000
  const worker = workerNameFor(p.data.app, p.data.key)!
  try {
    const json = await $fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: buildLogsQuery({ worker, level: p.data.level, from, to })
    })
    const { entries, error } = mapLogsResponse(json)
    return { data: { worker, entries }, error: scrub(error, token) }
  } catch (e) {
    return { data: null, error: scrub(cfErrorText(e), token) }
  }
})
