// GET /api/status/board — the Pipeline tab (#4349): the team's `pipeline_items`, each in the column
// `stageOf` gives NOW from the current waiting inbox cards (so "Waits on you" follows the inbox without
// a row write). Owner-only. Reads D1 + KV only — never GitHub; the card sync writes the rows.
// `readAt` is when the card sync last read GitHub (KV `cards-sync:finished:<team>`, #5736), null before the first sync.
// → { data: BoardRow[] | null, error, readAt: ReadAtRecord | null }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { requireStatusOwner } from '../../utils/github'
import { boardView, type BoardCard, type BoardItem, type BoardRow } from '../../utils/board-core'
import { getAllPipelineItems } from '../../../layers/pipeline/collections/items/server/database/queries'
import { getAllInboxCards } from '../../../layers/inbox/collections/cards/server/database/queries'
import { cardsSyncFinishedKey, type ReadAtRecord } from '../../../shared/read-at'

async function readAtOf(teamId: string): Promise<ReadAtRecord | null> {
  try {
    return (await useStorage('kv').getItem<ReadAtRecord>(cardsSyncFinishedKey(teamId))) ?? null
  } catch (e) {
    console.error('[status/board] read-at read failed', e)
    return null
  }
}

export default defineEventHandler(async (event): Promise<{ data: BoardRow[] | null, error: string | null, readAt: ReadAtRecord | null }> => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  const readAt = await readAtOf(team.id)
  try {
    const [rows, cards] = await Promise.all([getAllPipelineItems(team.id), getAllInboxCards(team.id)])
    return { data: boardView(rows as unknown as BoardItem[], cards as unknown as BoardCard[]), error: null, readAt }
  } catch (e) {
    console.error('[status/board]', e)
    return { data: null, error: `Could not read the board: ${e instanceof Error ? e.message : String(e)}`, readAt }
  }
})
