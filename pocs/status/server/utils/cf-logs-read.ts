// The one home of the Cloudflare browser-logs read (#4764): used by GET /api/status/logs and by the
// `read_console_logs` Claude tool. Uses the `$fetch` global, so it stays out of the pure scripts/lib/cf-logs-core.mjs.
// The token never leaves the server; Cloudflare's error text is passed on with the token scrubbed out.
import { buildLogsQuery, cfErrorText, mapLogsResponse, scrub, workerNameFor, type LogEntry, type LogsParams } from '../../../../scripts/lib/cf-logs-core.mjs'

export const LOGS_TOKEN_NOT_SET = 'Cloudflare logs token is not set on this Worker'

export interface LogsConfig { account: string, token: string }

/** The account id + token from runtime config; either one empty → the "not set" error. */
export function readLogsConfig(cfg: Record<string, unknown>):
  { data: LogsConfig, error: null } | { data: null, error: string } {
  const account = String(cfg.cloudflareAccountId || '')
  const token = String(cfg.cloudflareLogsToken || '')
  if (!account || !token) return { data: null, error: LOGS_TOKEN_NOT_SET }
  return { data: { account, token }, error: null }
}

/** One live query to Cloudflare's Workers Observability → entries newest first. Never throws. */
export async function readCfLogs(conf: LogsConfig, p: LogsParams):
  Promise<{ data: { worker: string, entries: LogEntry[] } | null, error: string | null }> {
  const { account, token } = conf
  const to = Date.now()
  const from = to - p.minutes * 60_000
  const worker = workerNameFor(p.app, p.key)!
  try {
    const json = await $fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: buildLogsQuery({ worker, level: p.level, session: p.session, from, to })
    })
    const { entries, error } = mapLogsResponse(json)
    return { data: { worker, entries }, error: scrub(error, token) }
  } catch (e) {
    return { data: null, error: scrub(cfErrorText(e), token) }
  }
}
