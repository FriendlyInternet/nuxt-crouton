/**
 * @crouton-package crouton-sales
 * @description Cloud → till config sync (#815, epic #801).
 *
 * Cloud: `collectConfigChanges` answers "what changed for this team since my
 * cursor" with config rows and delete markers, oldest first, paged.
 *
 * Till: `pullConfigChanges` asks for that after each push, runs every change
 * through `resolveConflict` (side = till) and applies the ones that win. The
 * cursor is kept in `sales_sync_pull_state`. Applying never writes the outbox,
 * so a pulled change is not echoed back to the cloud.
 *
 * Tie rule: the till's own version carries its device id and a cloud version
 * carries none, so on an equal timestamp the till keeps its row. The cloud's
 * ingest applies the same rule from the other side (its stored row has no
 * origin, the till's write has a device id), so both sides settle on the
 * till's version.
 *
 * Live event (#5876): while the event is live the till keeps its version only
 * for a row it changed and has not sent yet (an outbox entry with `synced_at`
 * null); any other row takes the online version. A re-offered row whose content
 * is unchanged is not rewritten.
 *
 * Time: a row the till applies is stored with `updatedAt = cloudTime - offset`,
 * so correcting it by the offset later gives back exactly the cloud's time.
 *
 * Team (#5900): the pull reply also carries the paired team as
 * `team: { id, name, slug }` (`loadPullTeam`). It goes one way only and only
 * those three columns: the till keeps it as its one `organization` row
 * (`ensureTillTeam`, written only when missing or changed) so a helper's PIN
 * login finds the team. A till that already holds another team's organization
 * applies nothing, keeps its cursor and logs one error per start.
 *
 * Print choice (#6020): the reply also carries `printTransports: [{ eventId,
 * transport }]` — every `print_transports` row of the device's team
 * (`loadPullPrintTransports`). The till applies it after the team check
 * (`applyPulledPrintTransports`): one way, only a missing or different row is
 * written, never the heartbeat columns, no outbox, no cursor change. The till
 * sends `drainerAge` (ms since its newest `local-drainer` tick,
 * `localDrainerAge`) and the cloud stamps `lastDrainerTickAt` on that team's
 * `local-drainer` rows (`stampDrainerHeartbeat`), so the online settings show
 * the till's printing as alive. An age, not a time, so the till's clock does
 * not matter.
 */
import { and, asc, eq, gte, inArray, isNull, ne } from 'drizzle-orm'
import {
  getAllPrintTransports,
  isPrintTransport,
  PRINT_TRANSPORT,
  type PrintTransport,
  shouldStampHeartbeat,
  upsertPrintTransport,
} from '@fyit/crouton-printing/server/utils/print-transport'
import { CONFIG_ENTITY_TYPES, type ConfigEntityType } from './config-capture'
import { correctTimestamp, resolveConflict, type ConfigVersion, type ConflictReason } from './config-conflict'
import { syncAuthHeaders, type PushOptions } from './cloud-sync-pusher'
import { coerceToColumns, liveEventStatus, loadTables, upsertRow } from './sync-ingest'
import { getClockOffset, updateClockOffset } from './sync-clock'
import type { OutboxEntityType } from './sync-outbox'

export const DEFAULT_PULL_LIMIT = 200
const MAX_PULL_PAGES = 20

export interface ConfigChange {
  entityType: ConfigEntityType
  entityId: string
  operation: 'upsert' | 'delete'
  /** Edit time (upsert) or delete time (delete), epoch ms on the cloud's clock. */
  at: number
  /** For a delete: the team the deleted row belonged to. */
  teamId?: string
  /** The full row, for an upsert. */
  row?: Record<string, unknown>
}

export interface PullReply {
  changes: ConfigChange[]
  /** Send back as `since` on the next pull. */
  cursor: number
  /** Send back as `skip`: how many changes at the `cursor` instant the client already has (only while `hasMore`). */
  skip: number
  hasMore: boolean
  serverNow: number
  /** The paired device's team (#5900); absent from an online kassa that predates it. */
  team?: PullTeam
  /** Each event's print choice for the device's team (#6020); absent from an online kassa that predates it. */
  printTransports?: PullPrintTransport[]
}

/** The only print-transport data that reaches a till. */
export interface PullPrintTransport {
  eventId: string
  transport: string
}

/** Cloud side: every print-transport row of the team, as `{ eventId, transport }` only. */
export async function loadPullPrintTransports(db: any, teamId: string): Promise<PullPrintTransport[]> {
  const rows = await getAllPrintTransports(db)
  return rows
    .filter((row: any) => row.teamId === teamId)
    .map((row: any) => ({ eventId: row.eventId, transport: row.transport }))
}

/**
 * Cloud side: stamp `lastDrainerTickAt = now - rawAge` on the team's
 * `local-drainer` rows, throttled against the tick (an older tick never
 * replaces a newer one). Bad input stamps nothing. Returns rows written.
 */
export async function stampDrainerHeartbeat(db: any, teamId: string, rawAge: unknown, now: Date = new Date()): Promise<number> {
  const tick = drainerTick(rawAge, now)
  if (!tick) return 0
  const rows = await getAllPrintTransports(db)
  const ids = rows
    .filter((row: any) => row.teamId === teamId && needsDrainerStamp(row, tick))
    .map((row: any) => row.eventId as string)
  if (ids.length === 0) return 0
  const { printTransports } = await import('@fyit/crouton-printing/server/database/schema')
  await db.update(printTransports)
    .set({ lastDrainerTickAt: tick.toISOString() })
    .where(inArray(printTransports.eventId, ids))
  return ids.length
}

/**
 * Till side: apply the pulled print choices. Writes only a missing or
 * different row (never the heartbeat columns), skips unknown values, leaves
 * events not in the list alone. No outbox, no cursor. Returns rows written.
 */
export async function applyPulledPrintTransports(db: any, list: unknown, teamId?: string | null): Promise<number> {
  if (!Array.isArray(list)) return 0
  const current = new Map<string, string>()
  for (const row of await getAllPrintTransports(db)) current.set(row.eventId, row.transport)
  const changed = list.filter(isPulledPrintTransport).filter(item => current.get(item.eventId) !== item.transport)
  for (const item of changed) {
    await upsertPrintTransport(db, { eventId: item.eventId, transport: item.transport, teamId })
  }
  return changed.length
}

/** A list item with a text event id and a known transport. */
function isPulledPrintTransport(item: any): item is { eventId: string, transport: PrintTransport } {
  return typeof item?.eventId === 'string' && item.eventId !== '' && isPrintTransport(item.transport)
}

/** A number, or non-empty text — never null, an array or an object. */
const isAgeInput = (raw: unknown): raw is number | string =>
  typeof raw === 'number' || (typeof raw === 'string' && raw !== '')

/** A drainer age of 0 ms or more, else null. */
function parseDrainerAge(raw: unknown): number | null {
  if (!isAgeInput(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** `now - age` as a valid date, else null (bad age, or too large for a date). */
function drainerTick(raw: unknown, now: Date): Date | null {
  const age = parseDrainerAge(raw)
  if (age === null) return null
  const tick = new Date(now.getTime() - age)
  return Number.isNaN(tick.getTime()) ? null : tick
}

/** A `local-drainer` row whose last tick is older than `tick` by the throttle window. */
const needsDrainerStamp = (row: any, tick: Date): boolean =>
  row.transport === PRINT_TRANSPORT.LOCAL_DRAINER && shouldStampHeartbeat(row.lastDrainerTickAt, tick)

/** A `local-drainer` row's tick in epoch ms, else null. */
function drainerTickMs(row: any): number | null {
  if (row.transport !== PRINT_TRANSPORT.LOCAL_DRAINER || !row.lastDrainerTickAt) return null
  const ms = Date.parse(row.lastDrainerTickAt)
  return Number.isNaN(ms) ? null : ms
}

function warnPrintSync(e: any): undefined {
  console.warn('[crouton-sales] print choice not synced:', e?.message)
  return undefined
}

/** Till side: ms since the newest `local-drainer` tick, or undefined when there is none. */
export async function localDrainerAge(db: any, now: number = Date.now()): Promise<number | undefined> {
  const ticks = (await getAllPrintTransports(db)).map(drainerTickMs).filter((ms): ms is number => ms !== null)
  if (ticks.length === 0) return undefined
  return Math.max(0, now - Math.max(...ticks))
}

/** The only team data that reaches a till. */
export interface PullTeam {
  id: string
  name: string
  slug: string
}

async function loadOrganization() {
  return (await import('@fyit/crouton-auth/server/database/schema/auth')).organization
}

/** Cloud side: the team's id, name and slug, or null when unknown. */
export async function loadPullTeam(db: any, teamId: string, organizationTable?: any): Promise<PullTeam | null> {
  const org = organizationTable ?? await loadOrganization()
  const [row] = await db.select({ id: org.id, name: org.name, slug: org.slug })
    .from(org).where(eq(org.id, teamId)).limit(1)
  return row ? { id: row.id, name: row.name, slug: row.slug } : null
}

/**
 * Till side: keep the paired team as the till's one organization row.
 * Writes only when the row is missing or its name/slug changed. Returns
 * 'mismatch' (and writes nothing) when the till holds another organization.
 */
export async function ensureTillTeam(db: any, team: PullTeam, organizationTable?: any): Promise<{ status: 'ok' } | { status: 'mismatch', local: { id: string, name: string } }> {
  const org = organizationTable ?? await loadOrganization()
  const [other] = await db.select({ id: org.id, name: org.name }).from(org).where(ne(org.id, team.id)).limit(1)
  if (other) return { status: 'mismatch', local: { id: other.id, name: other.name } }
  await writeTeamRow(db, org, team)
  return { status: 'ok' }
}

/** Insert the team row when missing, update it when name/slug changed, else write nothing. */
async function writeTeamRow(db: any, org: any, team: PullTeam): Promise<void> {
  const [row] = await db.select({ name: org.name, slug: org.slug }).from(org).where(eq(org.id, team.id)).limit(1)
  const values = { name: team.name, slug: team.slug }
  if (!row) await db.insert(org).values({ id: team.id, ...values })
  else if (!sameContent(row, values)) await db.update(org).set(values).where(eq(org.id, team.id))
}

/** Mismatches already logged in this process (`<local id>-><remote id>`). */
const loggedMismatches = new Set<string>()

const toMs = (v: unknown): number | null => {
  if (v == null) return null
  const ms = v instanceof Date ? v.getTime() : new Date(typeof v === 'number' ? v : String(v)).getTime()
  return Number.isNaN(ms) ? null : ms
}

async function loadTombstones() {
  return (await import('../database/schema')).salesSyncTombstones
}

async function loadOutbox() {
  return (await import('../database/schema')).salesSyncOutbox
}

const normalise = (v: unknown): unknown => {
  if (v instanceof Date) return v.getTime()
  if (v == null) return null
  if (typeof v === 'object') return JSON.stringify(v)
  return v
}

/** The till row already holds these values (ignoring `id` and `updatedAt`). */
const IGNORED_KEYS = new Set(['id', 'updatedAt'])

function sameContent(row: Record<string, unknown>, values: Record<string, unknown>): boolean {
  return Object.entries(values)
    .filter(([key]) => !IGNORED_KEYS.has(key))
    .every(([key, value]) => normalise(row[key]) === normalise(value))
}

export interface CollectOptions {
  limit?: number
  /** Changes at exactly `since` to leave out (already delivered on an earlier page). */
  skip?: number
  /** Injectable for tests. */
  tables?: Record<OutboxEntityType, any>
  tombstones?: any
}

/**
 * Cloud side: config changes for `teamId` at or after `since` (epoch ms).
 * The boundary is inclusive because stored times have second precision; a
 * repeated row is harmless since applying is idempotent.
 */
// fallow-ignore-next-line complexity -- one linear pass: read each source, merge, order, page
export async function collectConfigChanges(db: any, teamId: string, since: number, opts: CollectOptions = {}): Promise<PullReply> {
  const limit = Math.max(1, opts.limit ?? DEFAULT_PULL_LIMIT)
  const skip = Math.max(0, opts.skip ?? 0)
  // Each source is read deep enough to cover the skipped changes, one page, and one more to know there is a next page.
  const fetchLimit = limit + skip + 1
  const tables = opts.tables ?? await loadTables()
  const tombstones = opts.tombstones ?? await loadTombstones()
  const from = new Date(Math.max(0, since))
  const all: ConfigChange[] = []

  for (const type of CONFIG_ENTITY_TYPES) {
    const table = tables[type]
    if (!table) continue
    const rows = await db.select().from(table)
      .where(and(eq(table.teamId, teamId), gte(table.updatedAt, from)))
      .orderBy(asc(table.updatedAt)).limit(fetchLimit)
    for (const row of rows) {
      all.push({ entityType: type, entityId: row.id, operation: 'upsert', at: toMs(row.updatedAt) ?? 0, row })
    }
  }
  const marks = await db.select().from(tombstones)
    .where(and(eq(tombstones.teamId, teamId), gte(tombstones.deletedAt, from)))
    .orderBy(asc(tombstones.deletedAt)).limit(fetchLimit)
  for (const m of marks) {
    all.push({ entityType: m.entityType, entityId: m.entityId, operation: 'delete', at: toMs(m.deletedAt) ?? 0, teamId })
  }

  all.sort((a, b) => a.at - b.at || a.entityType.localeCompare(b.entityType) || a.entityId.localeCompare(b.entityId))

  // Drop what the client already has at the `since` instant, then take one page.
  let toSkip = skip
  const fresh = all.filter((c) => {
    if (toSkip > 0 && c.at === since) {
      toSkip--
      return false
    }
    return true
  })
  const hasMore = fresh.length > limit
  const changes = fresh.slice(0, limit)
  const cursor = changes.length > 0 ? changes[changes.length - 1]!.at : since
  const delivered = changes.filter(c => c.at === cursor).length
  return {
    changes,
    cursor,
    skip: hasMore ? delivered + (cursor === since ? skip : 0) : 0,
    hasMore,
    serverNow: Date.now(),
  }
}

/** A config write the till kept its own version of; for the audit log. */
export interface PullKept {
  entityType: ConfigEntityType
  entityId: string
  reason: ConflictReason
  local: ConfigVersion
  incoming: ConfigVersion
}

export interface ApplyPulledResult {
  applied: number
  kept: PullKept[]
  /** Changes for another team, never applied. */
  rejected: number
}

export interface ApplyPulledOptions {
  /** The till's team: a change for any other team is rejected. */
  teamId?: string
  /** The till's device id (tie-break origin). */
  deviceId?: string
  /** Cloud clock minus local clock; defaults to the last learned offset. */
  offsetMs?: number
  tables?: Record<OutboxEntityType, any>
  tombstones?: any
  /** Injectable for tests; the till's outbox (unsent edits win while live). */
  outbox?: any
}

/** Till side: apply pulled changes with the conflict rule. Never writes the outbox. */
// fallow-ignore-next-line complexity -- the conflict-rule walk (team guard, tombstone, verdict, apply) reads best in one place
export async function applyPulledChanges(db: any, changes: ConfigChange[], opts: ApplyPulledOptions = {}): Promise<ApplyPulledResult> {
  const result: ApplyPulledResult = { applied: 0, kept: [], rejected: 0 }
  if (changes.length === 0) return result
  const tables = opts.tables ?? await loadTables()
  const tombstones = opts.tombstones ?? await loadTombstones()
  let outbox = opts.outbox
  const offset = opts.offsetMs ?? getClockOffset()
  const origin = opts.deviceId || 'till'

  for (const change of changes) {
    const table = tables[change.entityType]
    if (!table) continue
    const incomingTeam = change.row?.teamId as string | undefined
    if (opts.teamId && incomingTeam && incomingTeam !== opts.teamId) {
      result.rejected++
      continue
    }

    const [row] = await db.select().from(table).where(eq(table.id, change.entityId)).limit(1)
    const [mark] = await db.select().from(tombstones)
      .where(and(eq(tombstones.entityType, change.entityType), eq(tombstones.entityId, change.entityId))).limit(1)
    if (row && opts.teamId && row.teamId !== opts.teamId) {
      result.rejected++
      continue
    }

    const isDelete = change.operation === 'delete'
    const incoming: ConfigVersion = isDelete
      ? { updatedAt: change.at, deletedAt: change.at, deviceId: null }
      : { updatedAt: change.at, deletedAt: null, deviceId: null }

    const values = isDelete ? null : coerceToColumns(table, { ...change.row, id: change.entityId, updatedAt: change.at - offset })
    // A re-offered row (the pull boundary is inclusive) the till already holds: nothing to do.
    if (row && values && sameContent(row, values)) continue

    let local: ConfigVersion | null = null
    if (row) local = { updatedAt: correctTimestamp(toMs(row.updatedAt) ?? 0, offset), deviceId: origin }
    else if (mark) local = { updatedAt: 0, deletedAt: correctTimestamp(toMs(mark.deletedAt) ?? 0, offset), deviceId: origin }

    if (local) {
      const status = await liveEventStatus(db, tables, { entityType: change.entityType as OutboxEntityType, entityId: change.entityId, payload: {} }, row, change.row ?? {})
      const eventLive = status === 'active'
      let unsentEdit = false
      if (eventLive) {
        outbox ??= await loadOutbox()
        const [pending] = await db.select({ seq: outbox.seq }).from(outbox)
          .where(and(eq(outbox.entityType, change.entityType), eq(outbox.entityId, change.entityId), isNull(outbox.syncedAt)))
          .limit(1)
        unsentEdit = !!pending
      }
      const verdict = resolveConflict(local, incoming, { eventLive, side: 'till', unsentEdit })
      if (verdict.decision === 'keep') {
        result.kept.push({ entityType: change.entityType, entityId: change.entityId, reason: verdict.reason, local, incoming })
        continue
      }
    }

    if (isDelete) {
      await db.delete(table).where(eq(table.id, change.entityId))
      const deletedAt = new Date(change.at - offset)
      const teamId = (row?.teamId ?? mark?.teamId ?? change.teamId ?? opts.teamId) as string | undefined
      if (teamId) {
        await db.insert(tombstones)
          .values({ entityType: change.entityType, entityId: change.entityId, teamId, deletedAt })
          .onConflictDoUpdate({ target: [tombstones.entityType, tombstones.entityId], set: { deletedAt } })
      }
    }
    else {
      await upsertRow(db, table, change.entityId, values!)
      // A newer cloud edit brings a deleted row back.
      if (mark) await db.delete(tombstones).where(and(eq(tombstones.entityType, change.entityType), eq(tombstones.entityId, change.entityId)))
    }
    result.applied++
  }
  return result
}

export interface PullOptions extends PushOptions {
  /** Pull endpoint URL; defaults to env CROUTON_SALES_CLOUD_SYNC_PULL_URL, else the ingest URL with `/ingest` → `/pull`. */
  pullUrl?: string
  /** The till's team (from pairing); rows for other teams are rejected. */
  teamId?: string
  limit?: number
  maxPages?: number
  tables?: Record<OutboxEntityType, any>
  tombstones?: any
  /** Injectable for tests; the till's outbox. */
  outbox?: any
  /** Injectable for tests; the cursor table. */
  pullState?: any
  /** Injectable for tests; crouton-auth's organization table. */
  organization?: any
  /** Injectable HTTP client for tests. */
  pullFetcher?: (url: string, init: Record<string, unknown>) => Promise<PullReply>
}

export function resolvePullUrl(opts: PullOptions): string {
  const explicit = opts.pullUrl || process.env.CROUTON_SALES_CLOUD_SYNC_PULL_URL
  if (explicit) return explicit
  const ingest = opts.url || process.env.CROUTON_SALES_CLOUD_SYNC_URL
  if (!ingest) throw new Error('CROUTON_SALES_CLOUD_SYNC_URL not set')
  return ingest.replace(/\/ingest\/?$/, '/pull')
}

export interface PullResult {
  pages: number
  applied: number
  kept: PullKept[]
  rejected: number
  cursor: number
}

/** Till side: pull until caught up (bounded), apply, persist the cursor after each page. */
// fallow-ignore-next-line complexity -- the paged pull loop with cursor persistence; splitting it would scatter the cursor invariants
export async function pullConfigChanges(db: any, opts: PullOptions = {}): Promise<PullResult> {
  const url = resolvePullUrl(opts)
  const headers = syncAuthHeaders(opts)
  const deviceId = opts.deviceId || process.env.CROUTON_SALES_DEVICE_ID || process.env.FANFARE_DEVICE_ID
  // The cloud scopes a pull to the paired device's team; the legacy shared key has none.
  if (!headers['x-device-id']) return { pages: 0, applied: 0, kept: [], rejected: 0, cursor: 0 }
  const stateId = deviceId || 'default'
  const pullState = opts.pullState ?? (await import('../database/schema')).salesSyncPullState
  const doFetch = opts.pullFetcher ?? (globalThis as any).$fetch

  const [state] = await db.select().from(pullState).where(eq(pullState.id, stateId)).limit(1)
  let cursor: number = state?.cursor ?? 0
  let skip: number = state?.skip ?? 0
  const out: PullResult = { pages: 0, applied: 0, kept: [], rejected: 0, cursor }
  // The print choice rides along; it never breaks the config pull (#6020).
  const drainerAge = await localDrainerAge(db).catch(warnPrintSync)

  for (let page = 0; page < (opts.maxPages ?? MAX_PULL_PAGES); page++) {
    const sentAt = Date.now()
    const reply: PullReply = await doFetch(url, {
      method: 'GET',
      headers,
      query: { since: cursor, skip, limit: opts.limit ?? DEFAULT_PULL_LIMIT, ...(drainerAge !== undefined ? { drainerAge } : {}) },
      timeout: opts.timeoutMs ?? 15000,
      retry: 0,
    })
    updateClockOffset(reply?.serverNow, sentAt, Date.now())
    if (reply?.team) {
      const team = await ensureTillTeam(db, reply.team, opts.organization)
      if (team.status === 'mismatch') {
        const key = `${team.local.id}->${reply.team.id}`
        if (!loggedMismatches.has(key)) {
          loggedMismatches.add(key)
          console.error(`[crouton-sales] this till belongs to team "${team.local.name}" but is paired to "${reply.team.name}" — nothing is synced. See apps/kassa/deploy/README.md, "Moving a till to another team".`)
        }
        // Apply nothing and keep the cursor.
        break
      }
    }
    // After the team check: a till of another team never gets here (#6020).
    await applyPulledPrintTransports(db, reply?.printTransports, reply?.team?.id ?? opts.teamId ?? null).catch(warnPrintSync)
    const changes = Array.isArray(reply?.changes) ? reply.changes : []
    const res = await applyPulledChanges(db, changes, {
      teamId: opts.teamId, deviceId, tables: opts.tables, tombstones: opts.tombstones, outbox: opts.outbox,
    })
    out.pages++
    out.applied += res.applied
    out.kept.push(...res.kept)
    out.rejected += res.rejected

    const next = typeof reply?.cursor === 'number' ? reply.cursor : cursor
    const nextSkip = typeof reply?.skip === 'number' ? reply.skip : 0
    // Save only after the page is applied: a crash re-pulls it, which is idempotent.
    if (next !== cursor || nextSkip !== skip) {
      const set = { cursor: next, skip: nextSkip, updatedAt: new Date() }
      await db.insert(pullState).values({ id: stateId, ...set }).onConflictDoUpdate({ target: pullState.id, set })
    }
    const advanced = next !== cursor || nextSkip !== skip
    cursor = next
    skip = nextSkip
    out.cursor = cursor
    if (!reply?.hasMore || !advanced) break
  }

  if (out.kept.length > 0) {
    console.info(`[crouton-sales] sync pull kept the till's version for ${out.kept.length} config row(s)`)
  }
  return out
}
