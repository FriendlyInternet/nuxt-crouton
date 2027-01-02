import { z } from 'zod'
import { COMMON_BLOCKS_TEXT, LAYOUT_WIDTHS_TEXT, MARKDOWN_INPUT_TEXT, editPageTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

export default defineMcpTool({
  name: 'edit_page',
  description: 'Insert, replace or delete TipTap blocks at a block index in one locale of a page. "insert" puts blocks before index (index = block count appends); "replace" swaps count (default blocks.length) blocks; "delete" removes count (default 1). Give blocks or markdown (converted for you), not both. Returns the new block list. '
    + `${COMMON_BLOCKS_TEXT} `
    + 'list_page_options lists every block this site accepts (images, embeds, package blocks) with an example node each; a block type the site doesn\'t have is refused. '
    + 'Changes the LIVE editor only. edit_page saves nothing itself; the owner clicks Save, or call save_page if they asked you to save. '
    + 'A layout block (paneBlock) in blocks is checked like add_layout (refused only for a non-layout or an unknown block) and the answer carries its `warnings` (parts the page ignores, or blocks your change pushes below each other) and `notes` (blocks that go below each other) when it has any. ' + `${LAYOUT_WIDTHS_TEXT} ` + 'To change a layout already on the page: read_page, then replace the block at its index — send the paneBlock back with all its attrs (incl. its block id) and change only layout. If `warnings` says your change makes blocks go below each other that sat side by side before, change the layout again before you save, unless the person asked for that row: keep their row as it was and put the new block in its own row, with a vertical split around the old row and the new block. Making the new block a button does not help: it still counts for the row\'s width. A layout inside another block is changed by replacing the outer block (edit_page indexes only top-level blocks).',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    pageId: z.string().describe('Page id from list_pages'),
    locale: z.string().describe('Locale, e.g. "fr"'),
    action: z.enum(['insert', 'replace', 'delete']),
    index: z.number().int().min(0).describe('Block index from read_page'),
    count: z.number().int().min(1).optional().describe('Blocks to replace / delete'),
    blocks: z.array(z.object({ type: z.string() }).passthrough()).optional()
      .describe('TipTap block nodes from list_page_options, e.g. { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Hi" }] }'),
    markdown: z.string().optional().describe(MARKDOWN_INPUT_TEXT)
  },
  async handler({ team, pageId, locale, action, index, count, blocks, markdown }) {
    return editPageTool(pagesAccess(), { team, pageId, locale, action, index, count, blocks, markdown }, pagesToolDeps())
  }
})
