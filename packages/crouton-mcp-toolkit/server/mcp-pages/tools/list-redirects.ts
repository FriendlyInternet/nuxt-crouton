import { z } from 'zod'
import { listRedirectsTool, REDIRECT_NO_DELETE_NOTE } from '../lib/core-settings'
import { redirectDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'list_redirects',
  description: `List a team's redirects (old address → new address, status code, on/off), like Admin → Team → Redirects. Needs site admin/owner. Redirects can't be deleted: ${REDIRECT_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams')
  },
  async handler({ team }) {
    return listRedirectsTool(pagesAccess(), { team }, redirectDeps())
  }
})
