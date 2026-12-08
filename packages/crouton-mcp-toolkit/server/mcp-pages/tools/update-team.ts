import { z } from 'zod'
import { updateTeamTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'update_team',
  description: 'Rename a team (same rule as Admin → Team → Settings: 2–50 characters; needs team admin/owner). Does not change the web address (slug) or logo.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    name: z.string().describe('the new team name, 2–50 characters')
  },
  async handler({ team, name }) {
    return updateTeamTool(pagesAccess(), { team, name }, coreSettingsDeps())
  }
})
