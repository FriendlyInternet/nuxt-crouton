import { z } from 'zod'
import { COMMON_BLOCKS_TEXT, MARKDOWN_INPUT_TEXT, createPageTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'

/**
 * The page settings a person sets in the admin, mirroring the create endpoint's
 * body (crouton-pages `pages-pages/index.post.ts`) minus status / publishedAt.
 * Shared by `create_page` and `update_page_settings` (#4194).
 * `visibility` takes the page schema's options (`schemas/pages.json`).
 */
export const pageSettingsInputSchema = {
  pageType: z.string().optional().describe('A page type id from list_page_options, default "pages:regular"'),
  visibility: z.enum(['public', 'members', 'admin', 'scoped', 'hidden']).optional()
    .describe('Who can see it, default "public" ("scoped": set the access code in the admin)'),
  showInNavigation: z.boolean().optional(),
  layout: z.string().optional(),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  ogImage: z.string().optional(),
  robots: z.string().optional().describe('e.g. "noindex"'),
  config: z.object({
    hideNav: z.boolean().optional(),
    hideAuthControls: z.boolean().optional(),
    requiredScope: z.string().optional()
  }).passthrough().optional(),
  // A plain shape strips unknown keys silently; these make the schema REFUSE them (Rule C)
  status: z.never().optional().describe('Not accepted: pages are created as drafts'),
  publishedAt: z.never().optional().describe('Not accepted: publish in the Pages admin')
}

/** `create_page`'s input: the new page's identity and content, plus the shared settings. */
export const createPageInputSchema = {
  team: z.string().describe('team slug or id from list_teams'),
  locale: z.string().describe('The app\'s default locale (other locales: edit_page on the new page)'),
  title: z.string().min(1),
  slug: z.string().min(1).describe('URL part, unique in the team, e.g. "about-us"'),
  parentId: z.string().optional().describe('Parent page id from list_pages (nests the page under it)'),
  blocks: z.array(z.object({ type: z.string() }).passthrough()).optional()
    .describe('TipTap block nodes, e.g. { "type": "paragraph", "content": [{ "type": "text", "text": "Hi" }] }; list_page_options lists every block this site accepts (images, embeds, package blocks) with an example node'),
  markdown: z.string().optional().describe(MARKDOWN_INPUT_TEXT),
  ...pageSettingsInputSchema
}

export default defineMcpTool({
  name: 'create_page',
  description: 'Create a new page as a DRAFT (never published) in a team, in the app\'s default locale, with its title, slug, optional parent, content and settings (who can see it, SEO, navigation). '
    + 'Saves the new page as a DRAFT right away (no Save needed). Give the content as blocks or as markdown (converted for you), not both. '
    + `${COMMON_BLOCKS_TEXT} `
    + 'Call list_page_options to see every page type and block this site offers (a block type the site doesn\'t have is refused). A layout block (paneBlock) in blocks is checked like add_layout. The owner publishes it in the Pages admin; set_home_page makes it the team\'s home page. Change its settings later with update_page_settings; move it with move_page. Returns { pageId }, plus `warnings` and `notes` when a layout block has any.',
  inputSchema: createPageInputSchema,
  async handler(args) {
    return createPageTool(pagesAccess(), args as Parameters<typeof createPageTool>[1], pagesToolDeps())
  }
})
