import { z } from 'zod'
import { savePageTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

/**
 * `save_page` (#5108): saves the page's live text (what the open editor shows)
 * into the saved page — content only, never publishes. Languages without live
 * text, or whose text equals the saved text, are skipped.
 */
export default defineMcpTool({
  name: 'save_page',
  description: 'Saves the page\'s live text (what the open editor shows) into the saved page, for the given languages or all languages with live text. '
    + 'Only content; never publishes. Call it only when the person asked to save.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    pageId: z.string().describe('A page id from list_pages'),
    locales: z.array(z.string()).optional()
      .describe('Languages to save, e.g. ["fr", "nl"]; leave out to save every language with live text')
  },
  async handler(args) {
    return savePageTool(pagesAccess(), args as Parameters<typeof savePageTool>[1], pagesToolDeps())
  }
})
