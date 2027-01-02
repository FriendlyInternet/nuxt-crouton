// GET /api/status/totest — things waiting for the owner to try, with link + steps (owner-only):
// merged PRs touching an app that carry a "How to test" section and have no owner "ok" reply.
// Reads only the stored copy (KV `status-totest:<team>`, #6148) — never GitHub. The copy is written at the
// end of every card sync by `writeToTest` (server/utils/apps-write.ts); `readAt` is when it was made.
// Before the first write → `data: null, readAt: null` plus a text; a failed KV read → `data: null` plus the
// error (never 500). → { data: StoredToTest[] | null, error, readAt }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { totestKey, type StoredToTest } from '../../utils/totest-core'
import type { StoredCopy } from '../../utils/stored-copy'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  try {
    const copy = await useStorage('kv').getItem<StoredCopy<StoredToTest>>(totestKey(team.id))
    if (!copy) return { data: null, error: 'Not read yet. The list fills in at the next read of GitHub.', readAt: null }
    return { data: copy.rows, error: copy.readAt.ok ? null : copy.readAt.problems, readAt: copy.readAt }
  } catch (e) {
    console.error('[status/totest]', e)
    const msg = `Could not read the stored list: ${e instanceof Error ? e.message : String(e)}`
    return { data: null, error: msg, readAt: { at: new Date().toISOString(), ok: false, problems: msg, lastOkAt: null } }
  }
})
