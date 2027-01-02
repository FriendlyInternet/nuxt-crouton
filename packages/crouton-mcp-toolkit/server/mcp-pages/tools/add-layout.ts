import { z } from 'zod'
import { LAYOUT_WIDTHS_TEXT, addLayoutTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

export default defineMcpTool({
  name: 'add_layout',
  description: 'Insert a layout block (a panes tree of blocks from list_layout_blocks) before a block index in one locale of a page. '
    + 'Refused only when it is not a layout or a block id is unknown. Returns `warnings` (parts the page would ignore — fix them) and `notes` (blocks that go below each other at 1280, 768 and 375 px; for a new layout the page does that by itself — tell the owner, nothing to fix). '
    + `${LAYOUT_WIDTHS_TEXT} `
    + 'Changes go into the open editor. add_layout saves nothing itself; the owner clicks Save, or call save_page if they asked you to save.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    pageId: z.string().describe('Page id from list_pages'),
    locale: z.string().describe('Locale, e.g. "fr"'),
    index: z.number().int().min(0).describe('Block index to insert before (block count appends)'),
    layout: z.union([z.string(), z.record(z.string(), z.any())])
      .describe('Layout tree, e.g. { "renderer": "panes", "root": { "type": "split", "direction": "horizontal", "children": [{ "type": "leaf", "blockId": "calendar" }, { "type": "leaf", "blockId": "bookings-list" }] } }'),
    height: z.number().int().min(120).max(4000).optional().describe('Block height in px (default 480)')
  },
  async handler({ team, pageId, locale, index, layout, height }) {
    return addLayoutTool(pagesAccess(), { team, pageId, locale, index, layout, height }, pagesToolDeps())
  }
})
