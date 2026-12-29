/**
 * @crouton-package crouton-sales
 * @description The till's own start answer: which team and which event (#5952).
 *
 * Only a paired venue till answers: cloud sync on (`CROUTON_SALES_CLOUD_SYNC`
 * = 1/true) AND a device id (`CROUTON_SALES_DEVICE_ID`, else the legacy
 * `FANFARE_DEVICE_ID` — the same reads the pull uses). Everywhere else
 * (Cloudflare, a dev box) it is `null`, which the route maps to 404.
 *
 * The till holds at most one `organization` row (`ensureTillTeam`). The answer
 * is exactly `{ teamSlug, eventSlug }` — either may be null (no team row yet /
 * no current event). Never the device id or secret.
 */
import { findCurrentEvent } from './current-event'

export interface TillStart {
  teamSlug: string | null
  eventSlug: string | null
}

type Env = Record<string, string | undefined>

async function loadOrganization() {
  return (await import('@fyit/crouton-auth/server/database/schema/auth')).organization
}

export function isPairedTill(env: Env = process.env): boolean {
  const flag = env.CROUTON_SALES_CLOUD_SYNC
  const syncOn = flag === '1' || flag === 'true'
  const deviceId = env.CROUTON_SALES_DEVICE_ID || env.FANFARE_DEVICE_ID
  return syncOn && !!deviceId
}

/** The till's one organization row (`ensureTillTeam`), or null before the first pull. */
async function loadTillTeam(db: any, organizationTable?: any): Promise<{ id: string, slug: string } | null> {
  const org = organizationTable ?? await loadOrganization()
  const [row] = await db.select({ id: org.id, slug: org.slug }).from(org).limit(1)
  return row ?? null
}

async function currentEventSlug(db: any, organizationId: string): Promise<string | null> {
  return (await findCurrentEvent(db, organizationId))?.slug ?? null
}

export async function resolveTillStart(db: any, env: Env = process.env, organizationTable?: any): Promise<TillStart | null> {
  if (!isPairedTill(env)) return null
  const team = await loadTillTeam(db, organizationTable)
  if (!team) return { teamSlug: null, eventSlug: null }
  return { teamSlug: team.slug, eventSlug: await currentEventSlug(db, team.id) }
}
