/**
 * Browser console → own server sender (#4620). Pure: timers, `send` and the clock
 * are injected, so it is unit-tested without a browser.
 *
 * Queue + batch: a flush every 5 s, or at once when 20 entries are waiting; the
 * plugin also flushes with `sendBeacon` on `pagehide` / `visibilitychange: hidden`.
 * A batch holds at most 50 entries AND its JSON body is at most 48 KB (UTF-8 bytes
 * of the exact string sent) — under the server's 64 KB limit and `sendBeacon`'s
 * ~64 KB limit. At most 500 entries per page session, then one "limit reached"
 * entry. Identical consecutive messages collapse into one with a `repeat` count.
 *
 * It NEVER throws and NEVER writes to the console: the console is what it reads,
 * so a log line here would feed itself. A failed send is dropped, not retried.
 */
import type { CaptureLevel } from './console-capture'
import { utf8Bytes } from './console-serialize'

export const LOGS_ENDPOINT = '/api/_feedback/logs'

export interface ShipEntry {
  level: CaptureLevel
  /** The serializer's redacted string (any stack is inside it). */
  msg: string
  /** `location.pathname` when the entry was recorded (no query string). */
  path: string
  /** Wall-clock ms when available, else the capture's counter. */
  t: number
  /** How many identical consecutive messages this entry stands for (> 1 only). */
  repeat?: number
}

export interface ShipperOptions {
  /** Delivers one batch body. May return a promise; a rejection or throw is swallowed. */
  send: (body: string, opts: { beacon: boolean }) => unknown
  /** Random id for this page session. */
  session: string
  intervalMs?: number
  flushAt?: number
  maxBatchEntries?: number
  maxBodyBytes?: number
  maxEntries?: number
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (h: unknown) => void
  now?: () => number
}

export interface Shipper {
  push: (entry: ShipEntry) => void
  /** Send everything queued now (`beacon` for page-hide). */
  flush: (beacon?: boolean) => void
  dispose: () => void
}

export const LIMIT_MESSAGE = '[crouton-feedback] console log limit reached — later entries of this page are not sent'

const DEFAULTS = {
  intervalMs: 5000,
  flushAt: 20,
  maxBatchEntries: 50,
  maxBodyBytes: 48 * 1024,
  maxEntries: 500,
  setInterval: (fn: () => void, ms: number): unknown => globalThis.setInterval(fn, ms),
  clearInterval: (h: unknown) => globalThis.clearInterval(h as ReturnType<typeof setInterval>),
  now: () => Date.now()
}

/** Run `fn`, swallowing any throw — this module must never throw into console.* callers. */
function quietly(fn: () => void): void {
  try {
    fn()
  }
  catch {
    // dropped on purpose — no retry storm, no console output
  }
}

/** Call `send`; a sync throw or an async rejection is dropped. */
function deliver(send: ShipperOptions['send'], body: string, beacon: boolean): void {
  quietly(() => {
    const r = send(body, { beacon }) as { catch?: (fn: () => void) => void } | undefined
    r?.catch?.(() => {})
  })
}

/**
 * Pack serialized entries into request bodies: each ≤ `maxEntries` entries and ≤
 * `maxBytes` UTF-8 bytes (measured on the exact string sent). The envelope is built by
 * hand so the size measured is the size sent. An entry too big to fit alone is dropped.
 */
export function packBatches(session: string, jsons: string[], maxEntries: number, maxBytes: number): string[] {
  const prefix = `${JSON.stringify({ session }).slice(0, -1)},"entries":[`
  const suffix = ']}'
  const envelope = utf8Bytes(prefix) + utf8Bytes(suffix)
  const batches: string[][] = [[]]
  let bytes = envelope
  for (const json of jsons) {
    const size = utf8Bytes(json)
    const current = batches[batches.length - 1]!
    const full = current.length >= maxEntries || bytes + size + current.length > maxBytes
    if (envelope + size > maxBytes) continue
    if (current.length && full) {
      batches.push([json])
      bytes = envelope + size
      continue
    }
    current.push(json)
    bytes += size
  }
  return batches.filter(b => b.length).map(b => prefix + b.join(',') + suffix)
}

/** Fold `entry` into the last queued one when it is the same message. */
function collapseRepeat(queue: ShipEntry[], entry: ShipEntry): boolean {
  const last = queue[queue.length - 1]
  if (!last || last.level !== entry.level || last.msg !== entry.msg) return false
  last.repeat = (last.repeat ?? 1) + 1
  return true
}

export function createConsoleShipper(options: ShipperOptions): Shipper {
  const o = { ...DEFAULTS, ...options }
  const queue: ShipEntry[] = []
  let accepted = 0

  const flush = (beacon = false) => quietly(() => {
    const jsons = queue.splice(0).map(e => JSON.stringify(e))
    for (const body of packBatches(o.session, jsons, o.maxBatchEntries, o.maxBodyBytes)) deliver(o.send, body, beacon)
  })

  const admit = (entry: ShipEntry) => {
    accepted++
    queue.push({ level: entry.level, msg: entry.msg, path: entry.path, t: entry.t })
    // The limit entry goes right after entry #maxEntries; everything later is dropped.
    if (accepted === o.maxEntries) queue.push({ level: 'warn', msg: LIMIT_MESSAGE, path: entry.path, t: o.now() })
  }

  const push = (entry: ShipEntry) => quietly(() => {
    if (collapseRepeat(queue, entry) || accepted >= o.maxEntries) return
    admit(entry)
    if (queue.length >= o.flushAt) flush()
  })

  const timer = o.setInterval(() => {
    if (queue.length) flush()
  }, o.intervalMs)

  return { push, flush, dispose: () => quietly(() => o.clearInterval(timer)) }
}

export interface LogGateOptions {
  /** One id per page load — reused on every start. */
  session: string
  makeShipper: (session: string) => Shipper
  /** Install the failed-request recorder on `window.fetch`. */
  wrapFetch: () => void
  /** Remove it again. */
  unwrapFetch: () => void
  /** Entries captured so far (sent once, on the first start that asks for it). */
  backlog: () => ShipEntry[]
}

export interface LogGate {
  push: (entry: ShipEntry) => void
  flush: (beacon?: boolean) => void
  start: (opts: { sendBacklog: boolean }) => void
  stop: () => void
  running: () => boolean
}

/**
 * Starts / stops the log sender with the staging review rule (#5307). While stopped
 * nothing leaves the page and `fetch` is not wrapped. `stop` drops the unsent queue
 * (no final flush — "off" means nothing more is sent). Pure; unit-tested.
 */
export function createLogGate(opts: LogGateOptions): LogGate {
  let shipper: Shipper | null = null
  let backlogSent = false

  /** The entries captured so far go out once per page load. */
  const sendBacklogOnce = (to: Shipper) => {
    if (backlogSent) return
    backlogSent = true
    opts.backlog().forEach(e => to.push(e))
  }

  const start = ({ sendBacklog }: { sendBacklog: boolean }) => {
    if (shipper) return
    shipper = opts.makeShipper(opts.session)
    opts.wrapFetch()
    if (sendBacklog) sendBacklogOnce(shipper)
  }

  const stop = () => {
    if (!shipper) return
    shipper.dispose()
    shipper = null
    opts.unwrapFetch()
  }

  return {
    push: (entry) => { shipper?.push(entry) },
    flush: (beacon) => { shipper?.flush(beacon) },
    start,
    stop,
    running: () => shipper !== null
  }
}

type BeaconNav = { sendBeacon?: (url: string, data: Blob) => boolean } | undefined

/** Hand `body` to `sendBeacon`; false when there is none or it refused the body. */
function tryBeacon(nav: BeaconNav, body: string): boolean {
  if (typeof nav?.sendBeacon !== 'function') return false
  return nav.sendBeacon(LOGS_ENDPOINT, new Blob([body], { type: 'application/json' }))
}

/**
 * The `send` the plugin gives the shipper: `sendBeacon` on page-hide (survives the page
 * going away), falling back to a same-origin `fetch` (keepalive when hiding). `fetchFn`
 * must be the UN-wrapped fetch so a failing send is never recorded as an entry.
 */
export function createLogSend(fetchFn: (url: string, init: RequestInit) => unknown, nav: BeaconNav): ShipperOptions['send'] {
  return (body, { beacon }) => {
    if (beacon && tryBeacon(nav, body)) return undefined
    return fetchFn(LOGS_ENDPOINT, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
      keepalive: beacon,
      credentials: 'same-origin'
    })
  }
}

/** Path of a request URL without query/hash (`/api/x?code=1` → `/api/x`). */
export function requestPath(url: string, base = 'http://localhost'): string {
  try {
    return new URL(url, base).pathname
  }
  catch {
    return String(url).split(/[?#]/)[0]!
  }
}

/** `{ method, path }` of a fetch call, path without query string. Never throws. */
export function describeRequest(input: any, init: any, base?: string): { method: string, path: string } {
  try {
    const url = typeof input === 'string' ? input : input.href ?? input.url
    const method = String(init?.method || input.method || 'GET').toUpperCase()
    return { method, path: requestPath(String(url), base) }
  }
  catch {
    return { method: 'GET', path: '' }
  }
}

/** The entry level for a response status, or null when the request did not fail. */
export function failureLevel(status: number): CaptureLevel | null {
  if (status >= 500) return 'error'
  return status >= 400 ? 'warn' : null
}

type FetchLike = (input: any, init?: any) => Promise<{ status: number }>
type Recorder = (level: CaptureLevel, args: unknown[]) => void

/**
 * Wrap `fetch` so a failed request (status ≥ 400, or a network error) is recorded as
 * a `warn`/`error` entry with method, path without query, and status. Requests to the
 * sender's own endpoint are skipped (a failing log send must not log itself).
 * The response / rejection is passed through untouched.
 */
export function wrapFetchForLogs<F extends FetchLike>(orig: F, record: Recorder, base?: string): F {
  const wrapped = async function (this: unknown, input: any, init?: any) {
    const { method, path } = describeRequest(input, init, base)
    if (path === LOGS_ENDPOINT) return orig.call(this, input, init)
    const note = (level: CaptureLevel, what: string | number) =>
      quietly(() => record(level, [`[fetch] ${method} ${path} → ${what}`]))
    try {
      const res = await orig.call(this, input, init)
      const level = failureLevel(res.status)
      if (level) note(level, res.status)
      return res
    }
    catch (err) {
      note('error', 'network error')
      throw err
    }
  }
  return wrapped as unknown as F
}
