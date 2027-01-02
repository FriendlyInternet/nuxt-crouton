// The "GitHub read at …" line (#5736): the rule behind app/components/ReadAt.vue. Pure.
// First match wins:
//   1. no record                                → "Not read from GitHub yet" (muted)
//   2. never read ok (`lastOkAt` null)          → warning "GitHub could not be read at HH:mm" (`at`)
//   3. last run not ok, or last ok > 40 min old → warning "No read from GitHub since HH:mm" (`lastOkAt`)
//   4. else                                     → "GitHub read at HH:mm · N minutes ago" (muted), "· with problems" when set
// Times in Europe/Brussels, as `ownerTime` (utils/dashboard.ts).
import { READ_FRESH_MS, type ReadAtRecord } from '../../shared/read-at'

export interface ReadAtLine {
  tone: 'muted' | 'warning'
  text: string
  problems: string | null
}

const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const hhmm = (iso: string) => fmt.format(new Date(iso))

function ago(iso: string, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000))
  if (min === 0) return 'just now'
  return min === 1 ? '1 minute ago' : `${min} minutes ago`
}

export function readAtLine(readAt: ReadAtRecord | null, now: Date): ReadAtLine {
  if (!readAt) return { tone: 'muted', text: 'Not read from GitHub yet', problems: null }
  if (!readAt.lastOkAt) return { tone: 'warning', text: `GitHub could not be read at ${hhmm(readAt.at)}`, problems: readAt.problems }
  if (!readAt.ok || now.getTime() - new Date(readAt.lastOkAt).getTime() > READ_FRESH_MS) {
    return { tone: 'warning', text: `No read from GitHub since ${hhmm(readAt.lastOkAt)}`, problems: readAt.ok ? null : readAt.problems }
  }
  const text = `GitHub read at ${hhmm(readAt.at)} · ${ago(readAt.at, now)}${readAt.problems ? ' · with problems' : ''}`
  return { tone: 'muted', text, problems: readAt.problems }
}

const joinProblems = (...texts: Array<string | null>) => texts.filter(Boolean).join('; ') || null

/**
 * The Apps tab shows two GitHub answers (apps + to test, #5782): one record for both.
 * - both ok → the one with the older `at`, problems joined
 * - a failed one with an earlier good read (`lastOkAt`, a stored copy keeping its rows, #6148) → `ok: false`,
 *   the later `at`, problems joined (a failed one without text → "<name> could not be read"), `lastOkAt` =
 *   the oldest of each failed one's `lastOkAt` and the ok one's `at`
 * - one ok, the failed one never read ok → `ok: true` with the ok one's times; the failed one's text (or
 *   "<name> could not be read") as problems
 * - neither ok, neither ever read ok → `ok: false`, the later `at`, `lastOkAt: null`
 * - one missing (its first load still pending) → the other as is
 */
export function olderReadAt(
  a: ReadAtRecord | null | undefined,
  b: ReadAtRecord | null | undefined,
  names: [string, string] = ['apps', 'to test']
): ReadAtRecord | null | undefined {
  if (!a) return b ?? a
  if (!b) return a
  if (a.ok && b.ok) return { ...earlier(a, b), problems: joinProblems(a.problems, b.problems) }
  if (keptRows(a) || keptRows(b)) return bothKept(a, b, names)
  if (a.ok || b.ok) {
    const [good, bad, badName] = a.ok ? [a, b, names[1]] : [b, a, names[0]]
    return { ...good, ok: true, problems: joinProblems(good.problems, failedText(bad, badName)) }
  }
  return { at: later(a, b).at, ok: false, problems: joinProblems(a.problems, b.problems), lastOkAt: null }
}

const earlier = (a: ReadAtRecord, b: ReadAtRecord) => (Date.parse(b.at) < Date.parse(a.at) ? b : a)
const later = (a: ReadAtRecord, b: ReadAtRecord) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)
/** A failed read that still holds rows from an earlier good read (a stored copy, #6148). */
const keptRows = (r: ReadAtRecord) => !r.ok && !!r.lastOkAt
const failedText = (r: ReadAtRecord, name: string) => r.problems ?? `${name} could not be read`
const problemOf = (r: ReadAtRecord, name: string) => (r.ok ? r.problems : failedText(r, name))
/** When this record's rows were last read ok: an ok record's `at`, a failed one's `lastOkAt`. */
const goodAt = (r: ReadAtRecord) => (r.ok ? r.at : r.lastOkAt)

/** At least one failed record kept earlier rows: not ok, the later `at`, the oldest good time. */
function bothKept(a: ReadAtRecord, b: ReadAtRecord, names: [string, string]): ReadAtRecord {
  const times = [goodAt(a), goodAt(b)].filter((t): t is string => !!t)
  const lastOkAt = times.reduce((x, y) => (Date.parse(y) < Date.parse(x) ? y : x))
  return { at: later(a, b).at, ok: false, problems: joinProblems(problemOf(a, names[0]), problemOf(b, names[1])), lastOkAt }
}

/** A tab reads GitHub again when you come back to it this long after the page got its data (#5782). */
export const TAB_REREAD_MS = 5 * 60_000

/** When an endpoint's load finished: `now` once it is done (ok or not), else null. */
export function loadFinishedAt(status: string, now: number): number | null {
  return status === 'success' || status === 'error' ? now : null
}

/**
 * Re-read a tab on select / page visible again? Measured from when the page got the answer (`loadedAt`),
 * not from `readAt.at`. Pass only the known (non-null) times; empty = first load still pending → false.
 * Due when any one time is 5 min old, the page is visible and no load of the tab is pending.
 */
export function tabRereadDue(o: { loadedAt: number[], now: number, visible: boolean, busy: boolean }): boolean {
  if (!o.visible || o.busy || !o.loadedAt.length) return false
  return o.loadedAt.some(t => o.now - t >= TAB_REREAD_MS)
}
