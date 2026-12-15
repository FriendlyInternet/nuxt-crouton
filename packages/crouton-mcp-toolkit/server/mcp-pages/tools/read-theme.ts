import { z } from 'zod'
import { readThemeTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'read_theme',
  description: 'Read a team\'s look (theme preset, main/neutral colour, corner radius, whether members may pick their own theme), the values allowed in this app, and whether colours/radius apply (only with the custom theme). Needs site admin/owner, like Admin → Team → Look and feel.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams')
  },
  async handler({ team }) {
    return readThemeTool(pagesAccess(), { team }, coreSettingsDeps())
  }
})
