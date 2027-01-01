// The Clock list writer (#6132): reads GitHub for each clock job (`CLOCK_JOBS`) — the workflow, for its
// name, and its last 10 dispatch runs by the Harness App: 22 fresh reads, plus 2 per cancelled clock run
// that started no job (#4269) — and stores the rows in KV `status-clock:<team>` = `{ rows, readAt }`.
// Run at the end of every card sync (cards-sync-run.ts), beside the Changes list writer;
// GET /api/status/clock reads only this copy. Each row is judged with `now` = the moment of this read,
// never when the list is opened, so an old copy never calls a job "missed".
// One workflow's failed read makes that row `unknown` with the reason and the copy stays ok; when every
// row failed the earlier rows are kept, marked not ok. Never throws.
// A cancelled clock run that never started a job (/runs/<id>/jobs total_count 0) counts as ran when a run of
// the same workflow created within 20 min after it succeeded (#4269); those two reads happen only for such a row.
import type { Storage } from 'unstorage'
import { CLOCK_JOBS } from './clock-jobs'
import { GRACE_MS, clockKey, clockRead, jobStatus, readError, unknownStatus, type GhRun, type JobStatus } from './clock-status-core'
import { ghFetch, type GhSource } from './github'
import { nextCopy, type StoredCopy } from './stored-copy'

const REPO = 'FriendlyInternet/nuxt-crouton'

/** The 11 clock job rows, as of `now`. */
async function readRows(gh: GhSource, now: Date): Promise<JobStatus[]> {
  return Promise.all(CLOCK_JOBS.map(async (job) => {
    const base = `/repos/${REPO}/actions/workflows/${job.workflow}`
    const [wf, runs] = await Promise.all([
      ghFetch<{ name?: string }>(gh, base, { fresh: true }),
      ghFetch<{ workflow_runs?: GhRun[] }>(gh, `${base}/runs?event=workflow_dispatch&actor=nuxt-harness%5Bbot%5D&per_page=10`, { fresh: true })
    ])
    const error = wf.error ?? runs.error
    if (error || !wf.data?.name) return unknownStatus(job, now, readError(error ?? 'No workflow name from GitHub'))
    const list = runs.data?.workflow_runs ?? []
    const first = jobStatus(job, now, list, wf.data.name)
    const id = first.lastRun?.id
    if (first.state !== 'failed' || first.lastRun?.conclusion !== 'cancelled' || !id) return first
    const jobs = await ghFetch<{ total_count?: number }>(gh, `/repos/${REPO}/actions/runs/${id}/jobs?per_page=1`, { fresh: true })
    if (jobs.error || jobs.data?.total_count !== 0) return first
    const from = first.lastRun.createdAt
    const to = new Date(Date.parse(from) + GRACE_MS).toISOString()
    const later = await ghFetch<{ workflow_runs?: GhRun[] }>(gh, `${base}/runs?per_page=20&created=${from}..${to}`, { fresh: true })
    if (later.error) return first
    return jobStatus(job, now, list, wf.data.name, later.data?.workflow_runs ?? [])
  }))
}

export async function writeClock({ gh, teamId, store, now = new Date() }: {
  gh: GhSource, teamId: string, store?: Storage, now?: Date
}): Promise<void> {
  if (!store) return
  try {
    const prev = await store.getItem<StoredCopy<JobStatus>>(clockKey(teamId))
    const rows = await readRows(gh, now)
    await store.setItem(clockKey(teamId), nextCopy(prev ?? null, clockRead(rows), now.toISOString()))
  } catch (e) {
    console.error('[clock-write]', e)
  }
}
