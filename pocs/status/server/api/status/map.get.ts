// GET /api/status/map — the Map tab's data (#5704): the team's map snapshot (KV `status-map:<teamId>`,
// written by the card sync from the open-issue list + claims) joined with the current board rows for
// `stage`, `checksRed`, `prNumber`, `prDraft` and `cards` (waiting inbox card ids, #5890). Owner-only. Reads KV + D1 only — never GitHub.
// Before the first sync → `data: null` plus a text; a failed read → `data: null` plus the error (never 500).
// → { data: { nodes, updatedAt } | null, error }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { requireStatusOwner } from '../../utils/github'
import { mapKey, mapView, type MapCard, type MapSnapshot } from '../../utils/map-core'
import type { BoardItem } from '../../utils/board-core'
import { getAllPipelineItems } from '../../../layers/pipeline/collections/items/server/database/queries'
import { getAllInboxCards } from '../../../layers/inbox/collections/cards/server/database/queries'

export default defineEventHandler(async (event): Promise<ReturnType<typeof mapView>> => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  try {
    const [snapshot, rows, cards] = await Promise.all([
      useStorage('kv').getItem<MapSnapshot>(mapKey(team.id)),
      getAllPipelineItems(team.id),
      getAllInboxCards(team.id)
    ])
    return mapView(snapshot ?? null, rows as unknown as BoardItem[], cards as unknown as MapCard[])
  } catch (e) {
    console.error('[status/map]', e)
    return { data: null, error: `Could not read the map: ${e instanceof Error ? e.message : String(e)}` }
  }
})
