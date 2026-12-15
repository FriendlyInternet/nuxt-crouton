// GET /api/status/logs?app=&key=pr<N>&level=&minutes= — a PR preview's browser-console entries, newest first,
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
