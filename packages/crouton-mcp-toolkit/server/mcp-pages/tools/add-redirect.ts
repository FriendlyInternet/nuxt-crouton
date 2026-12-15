import { z } from 'zod'
import { addRedirectTool, REDIRECT_NO_DELETE_NOTE } from '../lib/core-settings'
import { redirectDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'add_redirect',
  description: `Add a redirect from an old address to a new one on the team's site, with the rules of Admin → Team → Redirects (needs site admin/owner). Same-site paths only (start with a single /, no https://); one redirect per old address; it works at once. Redirects can't be deleted: ${REDIRECT_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    fromPath: z.string().describe('the old address, a same-site path such as /old-page'),
    toPath: z.string().describe('the new address, a same-site path such as /new-page'),
    statusCode: z.union([z.number(), z.string()]).optional().describe('301 (default, permanent), 302, 307 or 308'),
    isActive: z.boolean().optional().describe('on (default true) or off')
  },
  async handler({ team, fromPath, toPath, statusCode, isActive }) {
    return addRedirectTool(pagesAccess(), { team, fromPath, toPath, statusCode, isActive }, redirectDeps())
  }
})
