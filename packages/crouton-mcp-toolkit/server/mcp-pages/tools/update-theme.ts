import { z } from 'zod'
import { updateThemeTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'update_theme',
  description: 'Change a team\'s look, with the rules of Admin → Team → Look and feel (needs site admin/owner). Only the given values change; the rest is kept. Only themes read_theme lists. Colours and corner radius only apply with the custom theme (pass preset: \'custom\' to switch). Changing allowUserThemes is reset by the next Save on the Look and feel screen — tell the owner.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    preset: z.string().optional().describe('a theme read_theme lists, e.g. custom'),
    primary: z.string().optional().describe('main colour, e.g. blue (custom theme only)'),
    neutral: z.string().optional().describe('neutral colour, e.g. slate (custom theme only)'),
    radius: z.number().optional().describe('corner radius in rem: 0, 0.125, 0.25, 0.375 or 0.5 (custom theme only)'),
    allowUserThemes: z.boolean().optional().describe('whether members may pick their own theme; the Look and feel screen\'s next Save resets it')
  },
  async handler({ team, preset, primary, neutral, radius, allowUserThemes }) {
    return updateThemeTool(pagesAccess(), { team, preset, primary, neutral, radius, allowUserThemes }, coreSettingsDeps())
  }
})
