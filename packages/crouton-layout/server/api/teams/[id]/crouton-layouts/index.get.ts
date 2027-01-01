import { defineEventHandler } from 'nuxt/server'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { readTeamSavedBlocks } from '../../../../utils/saved-blocks'

/**
 * List the team's **saved blocks** (#5338), newest first: every `layout_configs`
 * row of this team whose id starts with `saved-block-` (never `default` or any
 * other layout). `tree.meta` is lifted to `icon` / `description`; the tree goes
 * back through `sanitizeLayoutTree` (which drops `meta`) and a row whose tree
 * fails it is skipped. The read is shared with crouton-pages (`readTeamSavedBlocks`, #6054).
 */
export default defineEventHandler(async (event) => {
  const { team } = await resolveTeamAndCheckMembership(event)
  return readTeamSavedBlocks(team.id)
})
