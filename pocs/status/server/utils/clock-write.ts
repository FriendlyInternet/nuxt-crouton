// The Clock list writer (#6132): reads GitHub for each clock job (`CLOCK_JOBS`) — the workflow, for its
// name, and its last 10 dispatch runs by the Harness App: 22 fresh reads, + 1–3 unfiltered reads per row in
// doubt (#6140), + 2 per cancelled clock run that started no job (#4269) — and stores the rows in KV
// `status-clock:<team>` = `{ rows, readAt }`.
// Run at the end of every card sync (cards-sync-run.ts), beside the Changes list writer;
// GET /api/status/clock reads only this copy. Each row is judged with `now` = the moment of this read,
// never when the list is opened, so an old copy never calls a job "missed".
// One workflow's failed read makes that row `unknown` with the reason (keeping the stored row's last run) and
// the copy stays ok; when every row failed the earlier rows are kept, marked not ok. Never throws.
// A cancelled clock run that never started a job (/runs/<id>/jobs total_count 0) counts as ran when a run of
// the same workflow created within 20 min after it succeeded (#4269); those two reads happen only for such a row.
// A row in doubt — `missed`, or its last run older than the stored row's — is checked against the unfiltered
// run list (`runs?per_page=100`, up to 3 pages) before it is believed (#6140): GitHub's filtered list was seen
// answering with old data. `settle` (clock-status-core.ts) decides the row from both reads.
import type { Storage } from 'unstorage'
import { CLOCK_JOBS, type ClockJob } from './clock-jobs'
import {
  GRACE_MS, clockKey, clockRead, inDoubt, jobStatus, readError, settle, unsureStatus,
  type Confirm, type GhRun, type JobStatus
} from './clock-status-core'
import { ghFetch, type GhSource } from './github'
import { nextCopy, type StoredCopy } from './stored-copy'

const REPO = 'FriendlyInternet/nuxt-crouton'
const PAGE = 100
const MAX_PAGES = 3

type RunsBody = { workflow_runs?: GhRun[] }

/**
 * #4269: a cancelled clock run that started no job → look for the run that took its place (within GRACE_MS).
 * Returns `row` unchanged when it is not such a row or a read fails.
 */
async function followUp(gh: GhSource, base: string, job: ClockJob, now: Date, list: GhRun[], name: string, row: JobStatus): Promise<JobStatus> {
  const id = row.lastRun?.id
  if (row.state !== 'failed' || row.lastRun?.conclusion !== 'cancelled' || !id) return row
  const jobs = await ghFetch<{ total_count?: number }>(gh, `/repos/${REPO}/actions/runs/${id}/jobs?per_page=1`, { fresh: true })
  if (jobs.error || jobs.data?.total_count !== 0) return row
  const from = row.lastRun.createdAt
  const to = new Date(Date.parse(from) + GRACE_MS).toISOString()
  const later = await ghFetch<RunsBody>(gh, `${base}/runs?per_page=20&created=${from}..${to}`, { fresh: true })
  if (later.error) return row
  return jobStatus(job, now, list, name, later.data?.workflow_runs ?? [])
}

/** The first read: the workflow's name and its filtered dispatch runs, judged (with the #4269 follow-up). */
async function readJob(gh: GhSource, base: string, job: ClockJob, now: Date): Promise<{ first: JobStatus, name: string, list: GhRun[] } | { error: string }> {
  const [wf, runs] = await Promise.all([
    ghFetch<{ name?: string }>(gh, base, { fresh: true }),
    ghFetch<RunsBody>(gh, `${base}/runs?event=workflow_dispatch&actor=nuxt-harness%5Bbot%5D&per_page=10`, { fresh: true })
  ])
  const error = wf.error ?? runs.error
  const name = wf.data?.name
  if (error || !name) return { error: error ?? 'No workflow name from GitHub' }
  const list = runs.data?.workflow_runs ?? []
  const first = await followUp(gh, base, job, now, list, name, jobStatus(job, now, list, name))
  return { first, name, list }
}

/** Whether a page of the unfiltered list ends at or before the slot (or is the last page). */
function pageReaches(page: GhRun[], due: number): boolean {
  if (page.length < PAGE) return true
  const oldest = Math.min(...page.map(r => Date.parse(r.created_at)))
  return oldest <= due
}

/**
 * The confirming read (#6140): the workflow's unfiltered run list, pages 1–3 while a full page still starts
 * after the slot, merged with the filtered list and judged again. Any failing page → its error.
 */
async function confirm(gh: GhSource, base: string, job: ClockJob, now: Date, name: string, list: GhRun[], first: JobStatus): Promise<Confirm> {
  const due = first.lastDue ? Date.parse(first.lastDue) : Number.NEGATIVE_INFINITY
  const all: GhRun[] = []
  let reaches = false
  for (let page = 1; page <= MAX_PAGES && !reaches; page++) {
    const suffix = page === 1 ? '' : `&page=${page}`
    const res = await ghFetch<RunsBody>(gh, `${base}/runs?per_page=${PAGE}${suffix}`, { fresh: true })
    if (res.error) return { error: res.error }
    const got = res.data?.workflow_runs ?? []
    all.push(...got)
    reaches = pageReaches(got, due)
  }
  const merged = [...new Map([...list, ...all].map(r => [r.id, r])).values()]
  const second = await followUp(gh, base, job, now, merged, name, jobStatus(job, now, merged, name))
  return { row: second, reaches }
}

/** One job's row as of `now`, checked against the stored row `prevRow` (#6140). */
async function readRow(gh: GhSource, job: ClockJob, now: Date, prevRow: JobStatus | undefined): Promise<JobStatus> {
  const base = `/repos/${REPO}/actions/workflows/${job.workflow}`
  const read = await readJob(gh, base, job, now)
  if ('error' in read) return unsureStatus(job, now, readError(read.error), prevRow)
  const check = inDoubt(read.first, prevRow) ? await confirm(gh, base, job, now, read.name, read.list, read.first) : null
  return settle(read.first, check, prevRow, job, now)
}

/** The 11 clock job rows, as of `now`; `prevRows` = the stored rows, to catch GitHub's old answers. */
async function readRows(gh: GhSource, now: Date, prevRows: JobStatus[]): Promise<JobStatus[]> {
  return Promise.all(CLOCK_JOBS.map(job => readRow(gh, job, now, prevRows.find(r => r.workflow === job.workflow))))
}

export async function writeClock({ gh, teamId, store, now = new Date() }: {
  gh: GhSource, teamId: string, store?: Storage, now?: Date
}): Promise<void> {
  if (!store) return
  try {
    const prev = await store.getItem<StoredCopy<JobStatus>>(clockKey(teamId))
    const rows = await readRows(gh, now, prev?.rows ?? [])
    await store.setItem(clockKey(teamId), nextCopy(prev ?? null, clockRead(rows), now.toISOString()))
  } catch (e) {
    console.error('[clock-write]', e)
  }
}
