// GET /api/status/clock — each clock job: last due slot, whether the clock ran it then, next due (owner-only, #4216).
// Reads only the stored copy (KV `status-clock:<team>`, #6132) — never GitHub. The copy is written at the end
// of every card sync by `writeClock` (server/utils/clock-write.ts); its rows are judged as of its `readAt`.
// The last row, the inbox stuck check (#4234), is built live here from the clock sync's KV record; its read
// errors are that row's text and never the tab-wide error.
// No copy yet → the inbox row alone plus a text, `readAt: null`; a failed KV read → the inbox row plus the
// error (never 500). → { data: JobStatus[], error, readAt }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { CARDS_SYNC_KEY } from '../../utils/clock-tick'
import type { CardsSyncRecord } from '../../utils/cards-sync-clock'
import { cardsSyncStatus, clockKey, type JobStatus } from '../../utils/clock-status-core'
import type { StoredCopy } from '../../utils/stored-copy'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  const now = new Date()
  const kv = useStorage('kv')

  let record: CardsSyncRecord | null = null
  try {
    record = (await kv.getItem<CardsSyncRecord>(CARDS_SYNC_KEY)) ?? null
  } catch {
    record = null // an unreadable record reads as no record
  }
  const env = (event?.context as { cloudflare?: { env?: Record<string, unknown> } } | undefined)?.cloudflare?.env
  const inbox = cardsSyncStatus(record, now, env?.CLOCK_ENABLED === '1')

  try {
    const copy = await kv.getItem<StoredCopy<JobStatus>>(clockKey(team.id))
    if (!copy) return { data: [inbox], error: 'Not read yet. The list fills in at the next read of GitHub.', readAt: null }
    // One job's failed read still shows as "with problems" in the read-time line; the inbox row's never does.
    const problems = copy.readAt.problems ?? copy.rows.find(r => r.error)?.error ?? null
    return { data: [...copy.rows, inbox], error: problems, readAt: { ...copy.readAt, problems } }
  } catch (e) {
    console.error('[status/clock]', e)
    const msg = `Could not read the stored list: ${e instanceof Error ? e.message : String(e)}`
    return { data: [inbox], error: msg, readAt: { at: now.toISOString(), ok: false, problems: msg, lastOkAt: null } }
  }
})
