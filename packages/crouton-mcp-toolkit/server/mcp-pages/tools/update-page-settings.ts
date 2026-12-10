import { z } from 'zod'
import { updatePageSettingsTool } from '../lib/tools'
import { pagesAccess, pagesToolDeps } from '../lib/deps'
import { pageSettingsInputSchema } from './create-page'

/**
 * `update_page_settings` (#4194): the same settings `create_page` takes, plus
 * per-locale title / slug / SEO. `.strict()` refuses `content` (or any other key)
 * inside a translation — this tool never writes a page's stored content.
 */
const updatePageSettingsInputSchema = {
  team: z.string().describe('team slug or id from list_teams'),
  pageId: z.string().describe('A page id from list_pages'),
  ...pageSettingsInputSchema,
  translations: z.record(z.string(), z.object({
    title: z.string().min(1).optional(),
    slug: z.string().min(1).optional(),
    seoTitle: z.string().optional(),
    seoDescription: z.string().optional()
  }).strict()).optional()
    .describe('Per locale, e.g. { "nl": { "title": "Over ons", "slug": "over-ons" } }; only the given fields change')
}

export default defineMcpTool({
  name: 'update_page_settings',
  description: 'Change an existing page\'s settings (who can see it, SEO, navigation, page type, layout) and per-locale title / slug / SEO, saved right away. '
    + 'Never publishes, unpublishes or deletes: status and publishedAt are refused. '
    + 'If the page is open in the Pages editor, reload it before saving there, or that Save puts the old settings back.',
  inputSchema: updatePageSettingsInputSchema,
  async handler(args) {
    return updatePageSettingsTool(pagesAccess(), args as Parameters<typeof updatePageSettingsTool>[1], pagesToolDeps())
  }
})
