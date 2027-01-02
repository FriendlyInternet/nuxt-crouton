// GET /api/status/apps — every app with a deploy.config.json, its staging URL, open PR previews
// and whether it has a review login, and, per preview, whether the inbox has a waiting review card
// for it (`asksOwner`, #3045). URLs only; the sign-in link stays behind /api/status/login.
// Reads only the stored copy (KV `status-apps:<team>`, #6148), never GitHub; `asksOwner` stays live from
// the inbox. The copy is written at the end of every card sync by `writeApps` (server/utils/apps-write.ts);
// `readAt` is when it was made. No copy yet → `data: null, readAt: null` plus a text; a failed KV read →
// `data: null` plus the error (never 500). The inbox error travels apart as `inboxError` (#5781).
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { appsKey, previewAsksOwner, type StoredApp, type WaitingCard } from '../../utils/live-apps-core'
import type { StoredCopy } from '../../utils/stored-copy'
import { getAllInboxCards } from '../../../layers/inbox/collections/cards/server/database/queries'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function readCards(teamId: string): Promise<{ cards: WaitingCard[] | null, error: string | null }> {
  try {
    const cards = await getAllInboxCards(teamId)
    return { cards: cards as unknown as WaitingCard[], error: null }
  } catch (e) {
    console.error('[status/apps]', e)
    return { cards: null, error: `Could not read the inbox: ${message(e)}` }
  }
}

async function readCopy(teamId: string): Promise<{ copy: StoredCopy<StoredApp> | null, error: string | null }> {
  try {
    return { copy: await useStorage('kv').getItem<StoredCopy<StoredApp>>(appsKey(teamId)), error: null }
  } catch (e) {
    console.error('[status/apps]', e)
    return { copy: null, error: `Could not read the stored list: ${message(e)}` }
  }
}

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  const [stored, inbox] = await Promise.all([readCopy(team.id), readCards(team.id)])
  if (stored.error) {
    const msg = stored.error
    return { data: null, error: msg, inboxError: inbox.error, readAt: { at: new Date().toISOString(), ok: false, problems: msg, lastOkAt: null } }
  }
  const copy = stored.copy
  if (!copy) return { data: null, error: 'Not read yet. The list fills in at the next read of GitHub.', inboxError: inbox.error, readAt: null }
  const cards = inbox.cards
  const data = copy.rows.map(a => ({
    ...a,
    previews: a.previews.map(p => ({ ...p, asksOwner: cards ? previewAsksOwner(p.pr, cards) : true }))
  }))
  return { data, error: copy.readAt.ok ? null : copy.readAt.problems, inboxError: inbox.error, readAt: copy.readAt }
})
