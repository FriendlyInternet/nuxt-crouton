import { z } from 'zod'
import { readSiteInfoTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'read_site_info',
  description: 'Read a team\'s site info (contact email, newsletter/calendar/registration links, social links) and whether a custom favicon is set. Needs site admin/owner, like Admin → Team → Site info.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams')
  },
  async handler({ team }) {
    return readSiteInfoTool(pagesAccess(), { team }, coreSettingsDeps())
  }
})
