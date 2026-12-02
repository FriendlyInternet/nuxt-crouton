import { z } from 'zod'
import { setHomePageTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

export default defineMcpTool({
  name: 'set_home_page',
  description: 'Make a top-level page the team\'s home page ("/"). The home page is the first published top-level page, so this moves the page to the top of the top-level page order (the other top-level pages keep their order after it). Saves the new order right away. Never publishes: a draft becomes "/" once the owner publishes it. Only a top-level page (no parent) can be the home page.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    pageId: z.string().describe('A top-level page id from list_pages (parentId null)')
  },
  async handler({ team, pageId }) {
    return setHomePageTool(pagesAccess(), { team, pageId }, pagesToolDeps())
  }
})
