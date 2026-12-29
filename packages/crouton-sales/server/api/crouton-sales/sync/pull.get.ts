/**
 * Cloud-side pull for config sync (#815, epic #801).
 *
 * A paired till asks "what changed since my cursor" and gets the config rows and
 * delete markers of its own team. Device-authed exactly like ingest; the
 * deprecated shared key has no team, so it cannot pull.
 *
 * Query: since (epoch ms cursor, default 0), skip (from the previous reply), limit (default 200, max 500),
 * drainerAge (optional, ms since the till's drainer last ticked — #6020)
 * Reply: { changes, cursor, skip, hasMore, serverNow, team?, printTransports } — send `cursor` and `skip` back.
 * `team` is the device's team as `{ id, name, slug }` (#5900); the till keeps it as its organization row.
 * `printTransports` is every event's print choice of that team as `{ eventId, transport }` (#6020); the
 * till applies it. `drainerAge` stamps `lastDrainerTickAt` on the team's `local-drainer` rows, so the
 * online settings show the till's printing as alive; a bad value stamps nothing and never breaks the pull.
 */
import { authenticateSync, deviceOf } from '../../../utils/cloud-sync-auth'
import { collectConfigChanges, DEFAULT_PULL_LIMIT, loadPullPrintTransports, loadPullTeam, stampDrainerHeartbeat } from '../../../utils/sync-pull'
import { recordSyncPull } from '../../../utils/sync-status'

// fallow-ignore-next-line complexity -- thin handler: query-param clamping only, the logic is unit-tested in sync-pull.ts
export default defineEventHandler(async (event) => {
  const device = deviceOf(await authenticateSync(event))
  if (!device) {
    throw createError({ status: 403, statusText: 'Config pull needs a paired device' })
  }

  const query = getQuery(event)
  const since = Number(query.since)
  const limit = Number(query.limit)
  const skip = Number(query.skip)
  const db = useDB()
  await recordSyncPull(db, device)
  const reply = await collectConfigChanges(
    db,
    device.teamId,
    Number.isFinite(since) && since > 0 ? since : 0,
    {
      limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 500) : DEFAULT_PULL_LIMIT,
      skip: Number.isFinite(skip) && skip > 0 ? Math.min(skip, 500) : 0,
    },
  )
  await stampDrainerHeartbeat(db, device.teamId, query.drainerAge)
    .catch((e: any) => console.warn('[crouton-sales] drainer heartbeat not stamped:', e?.message))
  const team = await loadPullTeam(db, device.teamId)
  return { ...reply, ...(team ? { team } : {}), printTransports: await loadPullPrintTransports(db, device.teamId) }
})
