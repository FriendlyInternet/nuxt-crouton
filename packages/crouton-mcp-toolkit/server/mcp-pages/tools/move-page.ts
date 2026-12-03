import { z } from 'zod'
import { movePageTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

export default defineMcpTool({
  name: 'move_page',
  description: 'Move a page (with its subpages) under another page, or to the top level with parentId null, at position `order` among its new siblings (0 = first; at the top level, first = the home page once published). '
    + 'Saved right away. Never publishes or deletes. Reload an open Pages editor before saving there.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    pageId: z.string().describe('The page to move, from list_pages'),
    parentId: z.string().nullable().describe('The new parent page id from list_pages, or null for the top level'),
    order: z.number().int().min(0).describe('Position among the new siblings, 0 = first')
  },
  async handler({ team, pageId, parentId, order }) {
    return movePageTool(pagesAccess(), { team, pageId, parentId, order }, pagesToolDeps())
  }
})
