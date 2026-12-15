import { z } from 'zod'
import { updateTeamTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'update_team',
  description: 'Change a team\'s name, web address (slug) and/or logo, with the same checks as Admin → Team → Settings (needs team admin/owner). An empty logo leaves it unchanged; the app\'s default team\'s address is refused.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    name: z.string().optional().describe('the new team name, 2–50 characters'),
    slug: z.string().optional().describe('the new web address (a–z, 0–9, hyphens); changing it breaks old links'),
    logo: z.string().optional().describe('an /images/… path or http(s) URL; empty = leave unchanged')
  },
  async handler({ team, name, slug, logo }) {
    return updateTeamTool(pagesAccess(), { team, name, slug, logo }, coreSettingsDeps())
  }
})
