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
