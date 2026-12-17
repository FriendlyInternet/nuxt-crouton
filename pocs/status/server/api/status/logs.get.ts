// GET /api/status/logs?app=&key=pr<N>|staging&level=&session=&minutes= — a PR preview's or staging's browser-console
// entries (one visit when `session` is given; then the look-back defaults to 7 days, #5341), newest first,
// read live from Cloudflare's Workers Observability (owner-only, #4682). Stores nothing. The Cloudflare call
// itself lives in server/utils/cf-logs-read.ts (shared with the `read_console_logs` Claude tool, #4764).
import { parseLogsParams } from '../../../../../scripts/lib/cf-logs-core.mjs'
import { readCfLogs, readLogsConfig } from '../../utils/cf-logs-read'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const c = readLogsConfig(useRuntimeConfig(event))
  if (c.error !== null) return { data: null, error: c.error }
  const p = parseLogsParams(getQuery(event))
  if (p.error !== null) throw createError({ statusCode: 400, statusMessage: p.error })
  return readCfLogs(c.data, p.data)
})
