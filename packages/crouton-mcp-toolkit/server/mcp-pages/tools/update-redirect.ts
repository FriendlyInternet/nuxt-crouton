import { z } from 'zod'
import { REDIRECT_NO_DELETE_NOTE, updateRedirectTool } from '../lib/core-settings'
import { redirectDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'update_redirect',
  description: `Change a redirect (its id from list_redirects) with the rules of Admin → Team → Redirects (needs site admin/owner). Only the given values change. Same-site paths only; one redirect per old address; it works at once. Redirects can't be deleted: ${REDIRECT_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    id: z.string().describe('the redirect id from list_redirects'),
    fromPath: z.string().optional().describe('the old address, a same-site path such as /old-page'),
    toPath: z.string().optional().describe('the new address, a same-site path such as /new-page'),
    statusCode: z.union([z.number(), z.string()]).optional().describe('301, 302, 307 or 308'),
    isActive: z.boolean().optional().describe('false switches the redirect off (instead of deleting it)')
  },
  async handler({ team, id, fromPath, toPath, statusCode, isActive }) {
    return updateRedirectTool(pagesAccess(), { team, id, fromPath, toPath, statusCode, isActive }, redirectDeps())
  }
})
