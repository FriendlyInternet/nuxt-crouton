// GET /api/cards/read-at — when the card sync last read GitHub for this team (#5736): the KV record
// `cards-sync:finished:<team>` written by `runCardsSync`, or null before the first sync. Owner-only.
// The inbox shows it as its top line (app/components/ReadAt.vue).
// → { data: ReadAtRecord | null }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { requireStatusOwner } from '../../utils/github'
import { cardsSyncFinishedKey, type ReadAtRecord } from '../../../shared/read-at'

export default defineEventHandler(async (event): Promise<{ data: ReadAtRecord | null }> => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  const data = await useStorage('kv').getItem<ReadAtRecord>(cardsSyncFinishedKey(team.id))
  return { data: data ?? null }
})
