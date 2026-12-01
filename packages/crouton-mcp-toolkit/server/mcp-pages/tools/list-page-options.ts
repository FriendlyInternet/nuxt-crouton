import { listPageOptionsTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

export default defineMcpTool({
  name: 'list_page_options',
  description: 'List what this site offers for page content: its page types (id, name, description, fields — use the id as create_page pageType) and the editor blocks a page can hold (type, name, description, fields, a ready-to-use example node — text, images, embeds, video, and blocks added by the site\'s packages). Put a block\'s example, with its attrs filled in, in create_page or edit_page blocks.',
  inputSchema: {},
  async handler() {
    return listPageOptionsTool(pagesAccess(), pagesToolDeps())
  }
})
