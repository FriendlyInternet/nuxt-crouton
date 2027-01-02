/**
 * `/mcp` — the live page tools for the Claude app (#3982, #4097).
 *
 * The toolkit's DEFAULT handler (no `name`): loaded ONLY when the app sets
 * `croutonMcpToolkit.pages: true` AND `croutonAuth.mcpOAuth: true` (module.ts
 * adds this folder through `mcp:definitions:paths`). The user pastes
 * `<origin>/mcp` into the Claude app and signs in (crouton-auth's MCP OAuth,
 * #4096); every request carries `Authorization: Bearer <access token>`, checked
 * by `resolveSignInAccess`. No page key, no session fallback.
 *
 * The token names a user, never a team: each tool takes a `team` argument
 * (from `list_teams`), checked on every call: the page tools with `canEditPages`,
 * `update_team` (#4609/#4932, a core-settings tool: name, slug, logo) with
 * `team:manage` — the Team settings screen's rule; `read_theme` / `update_theme`
 * (#4983) with `site:manage` — the Look and feel screen's rule; `read_site_info`
 * / `update_site_info` (#5005) with `site:manage` — the Site info screen's rule;
 * `list_redirects` / `add_redirect` / `update_redirect` (#5023) with
 * `site:manage` — the Redirects screen's rule (no tool deletes a redirect);
 * `list_translations` / `set_translation` (#5042) with `translations:manage` —
 * the Translations screen's rule (no tool deletes an override).
 */
import { createError, getHeader, getRequestURL, setResponseHeader, type H3Event } from 'h3'
import { resolveSignInAccess, signInDeps } from './lib/auth'
import listTeams from './tools/list-teams'
import listPages from './tools/list-pages'
import readPage from './tools/read-page'
import editPage from './tools/edit-page'
import addLayout from './tools/add-layout'
import listLayoutBlocks from './tools/list-layout-blocks'
import createPage from './tools/create-page'
import listPageOptions from './tools/list-page-options'
import setHomePage from './tools/set-home-page'
import updatePageSettings from './tools/update-page-settings'
import movePage from './tools/move-page'
import savePage from './tools/save-page'
import updateTeam from './tools/update-team'
import readTheme from './tools/read-theme'
import updateTheme from './tools/update-theme'
import readSiteInfo from './tools/read-site-info'
import updateSiteInfo from './tools/update-site-info'
import listRedirects from './tools/list-redirects'
import addRedirect from './tools/add-redirect'
import updateRedirect from './tools/update-redirect'
import listTranslations from './tools/list-translations'
import setTranslation from './tools/set-translation'
import { LAYOUT_BREAKPOINT_EXAMPLE } from './lib/tools'

/**
 * The request as the sign-in check reads it (URL + `Authorization`). Built by hand
 * rather than with h3's `toWebRequest`, which h3 v2 no longer exports.
 */
function signInRequest(event: H3Event): Request {
  const authorization = getHeader(event, 'authorization')
  return new Request(getRequestURL(event), { headers: authorization ? { authorization } : {} })
}

export default defineMcpHandler({
  description: 'Edit your teams\' pages live: changes appear in the open page editor; the owner saves, or save_page saves the text when asked. Create new pages as drafts.',
  instructions: [
    'Start with list_teams: it lists your teams and whether you may edit each one\'s pages. Pass that team\'s slug or id as `team` to every page tool.',
    'edit_page and add_layout change the LIVE document of a page — what the open editor shows. They never save by themselves: the owner reviews and clicks Save (Enregistrer). If the person asked you to save, call save_page, then tell them to reload an open editor before saving there.',
    'list_page_options lists this site\'s page types and the blocks a page can hold (text, images, embeds, package blocks), each with its fields and an example node.',
    'Then list_pages, then read_page to see the blocks and their indexes. Use edit_page to insert / replace / delete TipTap blocks at an index.',
    'To place a layout: list_layout_blocks first, arrange the blocks into a panes tree ({ renderer: "panes", root: { type: "split", direction: "horizontal", children: [{ type: "leaf", blockId }] } }),',
    'add_layout refuses it only when it is not a layout or a block id is unknown. It returns `warnings` for parts the page would ignore (a name in `buttons` that is no pane id or block id of the layout, a breakpoint `root` with another shape) — fix them — and `notes` for blocks that go below each other at a width, which the page does by itself for a new layout: tell the owner, there is nothing to fix.',
    'To choose something at a width, add `breakpoints` and always send `exactBreakpoints: true` (without it a width is rounded down to 0, 480, 720 or 960). A breakpoint counts from its `minWidth` up, until a larger one sets the same field; keep `minWidth` at 960 or less. A block named in `buttons` (its pane `id` or its block id) is drawn as a button that opens the block when clicked. A breakpoint `root` repeats the same blocks, order and `id`s; only `defaultSize` may differ.',
    `Example, the chart a button below 480 px and a block from there: ${LAYOUT_BREAKPOINT_EXAMPLE}`,
    'A paneBlock in edit_page / create_page blocks is checked like add_layout. To change a layout already on a page, read_page, then edit_page replace that block (same attrs, new layout) — add_layout only adds a new one. Its `warnings` also name blocks your change pushes below each other that sat side by side before: change the layout again.',
    'To start a new page use create_page (default locale, title, slug, optional parentId / blocks or markdown / settings): it is saved as a DRAFT and never published — the owner publishes it in the Pages admin.',
    'create_page and edit_page take the content as TipTap blocks or as markdown (converted for you: lists, links, images become imageBlock); an image may be an external https URL (stored as a link).',
    'create_page saves a draft at once; edit_page / add_layout change only the open editor, so after editing tell the owner to click Save (Enregistrer), unless they asked you to save: then call save_page.',
    'The owner can throw away unsaved edits in the editor ("Reset to last save"): the page then goes back to its last saved version, so read_page again before editing further.',
    'To make a page the team\'s home page ("/") use set_home_page.',
    'To change a page\'s settings or per-locale title/slug/SEO use update_page_settings; to move or reorder a page use move_page. Both save at once and never publish; tell the owner to reload an open editor before saving.',
    'To change a team\'s name, web address (slug) or logo use update_team (team, name?, slug?, logo?): only a team admin/owner may, with the Team settings screen\'s checks; an empty logo leaves it unchanged; if the slug changes, tell the owner old links stop working.',
    'To see or change a site\'s look (theme, main/neutral colour, corner radius, whether members may pick their own theme) use read_theme then update_theme: only a site admin/owner may; only the themes read_theme lists; colours and corners only with preset \'custom\' (pass preset: \'custom\' to switch); if you change allowUserThemes tell the owner that saving the Look and feel screen later turns it back on.',
    'To see or change a site\'s contact email, newsletter/calendar/registration links or social links use read_site_info then update_site_info: only a site admin/owner may; Claude can remove a custom favicon but not set one (upload it in Admin → Team → Site info); turning the public site on or off is done in the admin.',
    'To see or change a site\'s redirects use list_redirects, add_redirect, update_redirect: only a site admin/owner may; same-site paths only, one redirect per old address; redirects can\'t be deleted — switch one off with update_redirect (isActive: false).',
    'To see or change a site\'s interface texts use list_translations then set_translation: only users with the translations permission may; changed by key (e.g. table.search); find a text by its words with list_translations\' search, then change it by key — when several keys match, ask the owner which one first; only the site\'s languages; a text the system locks is refused; changes can\'t be deleted — set the text back instead.'
  ].join(' '),
  tools: [listTeams, listPages, readPage, editPage, addLayout, listLayoutBlocks, createPage, listPageOptions, setHomePage, updatePageSettings, movePage, savePage, updateTeam, readTheme, updateTheme, readSiteInfo, updateSiteInfo, listRedirects, addRedirect, updateRedirect, listTranslations, setTranslation],
  // Explicitly empty: a missing field makes the toolkit fall back to the shared
  // pool (`defaultHandlerStrategy: 'orphans'`), which would hand every signed-in
  // user the generic collection resources and the data-entry prompt.
  resources: [],
  prompts: [],
  middleware: async (event) => {
    const { data, error } = await resolveSignInAccess(signInRequest(event), await signInDeps(event))
    if (error) {
      const challenge = (error.headers as Record<string, string> | undefined)?.['WWW-Authenticate']
      // Set on the response (h3 v1 keeps it on a thrown error) AND on the error (h3 v2 reads it there)
      if (challenge) setResponseHeader(event, 'WWW-Authenticate', challenge)
      throw createError({
        status: error.statusCode,
        statusText: error.message,
        ...(challenge ? { headers: { 'WWW-Authenticate': challenge } } : {})
      } as Parameters<typeof createError>[0])
    }
    event.context.croutonMcpPages = data
  }
})
