/**
 * The twelve page tools (#3982, #4097, #4193, #4606, #4613, #4194, #5108), as plain functions with injected deps so
 * the rules are testable without Nitro:
 *
 * - **Rule A — team isolation.** The team comes from the tool's `team` argument
 *   and is checked with crouton-auth's `canEditPages(teamId, userId)` before any
 *   page or room is read (else `pas accès aux pages de cette équipe`). Every page
 *   tool then asks the page source for the page IN THAT TEAM; `null` →
 *   `page not found`, before any room is read or written.
 * - **Rule B — never save by themselves.** The live tools only touch the page's
 *   live collab room (what the open editor shows). They never write the page
 *   record — the owner reviews and clicks Save. `save_page` (#5108) saves the
 *   live text into the page record only when the person asked: content only,
 *   never status, publishedAt, slug, title or config. Exceptions: `create_page` (Rule C),
 *   `set_home_page`, which writes only the team's top-level page `order` (#4613),
 *   `update_page_settings`, which writes settings and per-locale title / slug /
 *   SEO (never status, publishedAt or content), and `move_page`, which writes
 *   parent / order with the subtree's paths (#4194). Those two tell the owner to
 *   reload an open editor, whose Save would otherwise write the old settings back.
 * - **Rule C — create only drafts (#4193).** `create_page` inserts a NEW page,
 *   always `status: 'draft'` with no `publishedAt`; it refuses any status /
 *   publishedAt input. No tool publishes or deletes a page.
 * - **Rule D — blocks the site has (#4613).** `create_page` / `edit_page` take
 *   `blocks` or `markdown` (converted by `markdown.ts`), not both, and refuse a
 *   top-level block type the site's editor doesn't have (the #4606 catalog), and
 *   check every `paneBlock` layout, at any depth, with `checkLayout` (as
 *   `add_layout` does): refused → `layout refused: …`, else the cleaned tree is
 *   stored and its warnings (ignored parts) and notes (rows below each other)
 *   returned (#5617, #5821).
 *
 * The tool files in `server/mcp-pages/tools/` are thin glue that build `deps` from
 * crouton-pages / crouton-collab / crouton-layout / crouton-auth and call these.
 */
import type * as Y from 'yjs'
import {
  caretForFragmentEdit,
  editYFragment,
  hasFragmentContent,
  isTiptapElementNode,
  seedClientId,
  seedYFragment,
  yFragmentToTiptap,
  type FragmentEditOp,
  type TiptapDoc,
  type TiptapNode
} from '@fyit/crouton-collab/shared/tiptap-yjs'
import type { PagesAccess } from './auth'
import type { PageCatalog } from './page-catalog'
import { markdownToBlocks } from './markdown'

// ─── deps ───────────────────────────────────────────────────────────────────

/** The page settings `create_page` may give a new page (everything but publishing). */
export interface PagesToolCreateSettings {
  pageType?: string
  visibility?: string
  showInNavigation?: boolean
  layout?: string
  seoTitle?: string
  seoDescription?: string
  ogImage?: string
  robots?: string
  config?: Record<string, unknown>
}

export interface PagesToolCreateInput extends PagesToolCreateSettings {
  locale: string
  title: string
  slug: string
  parentId?: string
  blocks?: unknown[]
  /** Markdown instead of `blocks`; converted to blocks before the page source sees it. */
  markdown?: string
}

export interface PagesToolPageSource {
  listTeamPagesForMcp: (teamId: string) => Promise<unknown[]>
  getStoredPageContentForMcp: (teamId: string, pageId: string, locale: string) => Promise<{ id: string, locale: string, content: unknown, unreadable?: true } | null>
  /** crouton-pages' one write: a NEW draft page (#4193). */
  createPageForMcp: (teamId: string, userId: string, input: PagesToolCreateInput) => Promise<{
    data: { pageId: string } | null
    error: 'parent_not_found' | 'slug_taken' | null
  }>
  /** crouton-pages' order-only write: this top-level page first (#4613). Never publishes. */
  setHomePageForMcp?: (teamId: string, pageId: string) => Promise<{
    /** `previousOrder` / `wasHome` (#4843): the page's order before, and whether it already was home (missing = not home). */
    data: { pageId: string, status: string, previousOrder?: number, wasHome?: boolean } | null
    error: 'page_not_found' | 'not_root' | null
  }>
  /** crouton-pages' settings write (#4194): never status, publishedAt, content or placement. */
  updatePageSettingsForMcp?: (teamId: string, userId: string, pageId: string, input: PagesToolSettingsInput) => Promise<{
    /** `before` / `after` (#4843): the old → new value of each written setting / `translations.<locale>` field. */
    data: { pageId: string, status: string, before?: Record<string, unknown>, after?: Record<string, unknown> } | null
    error: 'page_not_found' | 'slug_taken' | null
    /** The locale and slug that clashed, when `slug_taken`. */
    slug?: { locale: string, slug: string }
  }>
  /** crouton-pages' move (#4194): parent + order, subtree paths, new siblings renumbered. */
  movePageForMcp?: (teamId: string, userId: string, pageId: string, parentId: string | null, order: number) => Promise<{
    /** `previousParentId` / `previousOrder` (#4843): where the page was before the move. */
    data: { pageId: string, parentId: string | null, order: number, previousParentId?: string | null, previousOrder?: number } | null
    error: 'page_not_found' | 'parent_not_found' | 'into_own_subpage' | null
  }>
  /** crouton-pages' content save (#5108): the given languages' live text, content only. Never publishes. */
  savePageContentForMcp?: (teamId: string, userId: string, pageId: string, contents: Record<string, unknown>) => Promise<{
    data: {
      pageId: string
      saved: string[]
      before: Record<string, unknown> | null
      after: Record<string, unknown> | null
      metadata: Record<string, unknown>
    } | null
    error: 'page_not_found' | null
  }>
}

/** Per-locale fields `update_page_settings` may change (never `content`). */
export interface PagesToolTranslationPatch {
  title?: string
  slug?: string
  seoTitle?: string
  seoDescription?: string
}

export interface PagesToolSettingsInput extends PagesToolCreateSettings {
  translations?: Record<string, PagesToolTranslationPatch>
}

export interface PagesToolRoomRef {
  teamId: string
  roomType: string
  roomId: string
  actorId: string
}

/** The editor's short-lived presence sent with an edit (#4094) — crouton-collab's `CollabServerPresence`. */
export interface PagesToolPresence {
  clientId: number
  user: { id: string, name: string, color: string }
  caret: { anchor: unknown, head: unknown } | null
  fragment: string
  block: { index: number, type: string } | null
}

export interface PagesToolRoom {
  readCollabRoomDoc: (ref: PagesToolRoomRef) => Promise<{ doc: Y.Doc | null, error: string | null }>
  updateCollabRoomDoc: (
    ref: PagesToolRoomRef,
    mutate: (doc: Y.Doc) => void,
    options?: { presence?: (doc: Y.Doc) => PagesToolPresence | null }
  ) => Promise<{ doc: Y.Doc | null, error: string | null }>
}

export interface PagesToolBlockDefinition {
  id: string
  name: string
  description?: string
  minWidth?: number
  minHeight?: number
  sizing?: unknown
  configSchema?: Array<{ name: string }>
}

export interface PagesToolLayoutCheck {
  ok: boolean
  tree?: unknown
  errors: string[]
  /** Parts of the layout the page would ignore (never refuse). */
  warnings: string[]
  /** Per width, the blocks that go below each other there (information, #5821). */
  notes: string[]
}

export interface PagesToolTeam {
  id: string
  slug: string
  name: string
}

export interface PagesToolTeams {
  /** A team by id, else by slug; null when neither matches. */
  findTeam: (idOrSlug: string) => Promise<PagesToolTeam | null>
  /** The single page-edit rule (crouton-auth `canEditPages`). */
  canEditPages: (teamId: string, userId: string) => Promise<boolean>
  /** The user's teams, straight from the database (no session). */
  listUserTeams: (userId: string) => Promise<Array<PagesToolTeam & { role: string }>>
}

/** crouton-collab's server-side "this collection changed" signal (#4746). */
export interface PagesToolSync {
  signalCollectionChange: (teamId: string, collection: string) => Promise<unknown>
}

/** One Activité entry for a page write a tool saved directly (#4843). */
export interface PagesToolActivityInput {
  teamId: string
  operation: 'create' | 'update'
  itemId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  /** The connection's person (`access.userId`). */
  userId: string
  /** The consent row id (`access.tokenId`): which app connection did it (#5100). */
  consentId?: string
  /** Extra History metadata (#5108: a text save's `locales` / `itemTitle` / `versions`). */
  metadata?: Record<string, unknown>
}

export interface PagesToolDeps {
  teams: PagesToolTeams
  pages: PagesToolPageSource
  room: PagesToolRoom
  /** Tells open Pages lists the page list changed (collab sites only). */
  sync?: PagesToolSync
  /** Records the saved page writes on Activité (`lib/activity.ts`); never fails a write. */
  activity?: { record: (input: PagesToolActivityInput) => Promise<void> }
  registry: Record<string, PagesToolBlockDefinition>
  checkLayout: (input: unknown, registry: any) => PagesToolLayoutCheck
  /**
   * crouton-layout `newlyStacked` (#6149): for `edit_page replace`, the lines for blocks the
   * change pushed below each other that sat side by side before. Optional: absent → no lines.
   */
  newlyStacked?: (before: unknown, after: unknown, registry: any) => string[]
  /** The app's default locale — a new page starts in it (the create endpoint's rule). */
  defaultLocale: string
  /** The site's languages (crouton-i18n `supportedLocales`), for `save_page` (#5108). */
  supportedLocales?: string[]
  /** The registered page type ids (`appId:typeId`, `layer:collection-detail`). */
  pageTypes: string[]
  /** The site's page types and editor blocks with their fields (#4606, `page-catalog.ts`). */
  catalog?: PageCatalog
}

// ─── results ────────────────────────────────────────────────────────────────

export interface PagesToolResult {
  [key: string]: unknown
  content: Array<{ type: 'text', text: string }>
  isError?: boolean
}

export function ok(data: unknown): PagesToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] }
}

export function fail(message: string): PagesToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

export const NO_ACCESS_ERROR = 'Pas accès : connectez-vous via <origin>/mcp'
const TEAM_NO_ACCESS_ERROR = 'pas accès aux pages de cette équipe'
const PAGE_NOT_FOUND_ERROR = 'page not found'
/** The saved text is not in the editor's format (stored HTML / plain text, #5697): read gives no blocks, edits refuse (#5729). */
export const UNREADABLE_PAGE_NOTE = 'This page has text in another format (stored as HTML). Open it in the page editor and save it once before these tools can read or change it. If the editor shows a warning there, these tools can\'t change this page.'

// ─── helpers ────────────────────────────────────────────────────────────────

const PAGES_ROOM_TYPE = 'pagesPages'
/** The collection key the Pages lists refresh on (`useCollectionQuery('pagesPages')`). */
export const PAGES_COLLECTION = 'pagesPages'

/**
 * After a write that changes the page list, tell the team's open Pages lists to
 * refresh (#4746). A failed signal never fails the write.
 */
async function signalPagesChanged(deps: PagesToolDeps, teamId: string): Promise<void> {
  try {
    await deps.sync?.signalCollectionChange(teamId, PAGES_COLLECTION)
  } catch {
    // the page is saved; the open list refreshes on its next load
  }
}

/** One Activité entry for a saved page write (#4843). A failed record never fails the write. */
async function recordPageActivity(deps: PagesToolDeps, input: PagesToolActivityInput): Promise<void> {
  try {
    await deps.activity?.record(input)
  } catch {
    // the page is saved; Activité is best-effort
  }
}

interface PageChange { before?: Record<string, unknown> | null, after?: Record<string, unknown> | null, metadata?: Record<string, unknown> }

/** One `update` entry for the page (#4843); `null` change = nothing to record. */
async function recordPageUpdate(deps: PagesToolDeps, teamId: string, access: PagesAccess, itemId: string, change: PageChange | null): Promise<void> {
  if (!change) return
  await recordPageActivity(deps, { teamId, operation: 'update', itemId, ...changeFields(change), userId: access.userId, consentId: access.tokenId })
}

/** The entry's before / after (null when missing) and its metadata, when any. */
function changeFields(change: PageChange): Pick<PagesToolActivityInput, 'before' | 'after' | 'metadata'> {
  const metadata = change.metadata ? { metadata: change.metadata } : {}
  return { before: change.before ?? null, after: change.after ?? null, ...metadata }
}

type HomeData = NonNullable<Awaited<ReturnType<NonNullable<PagesToolPageSource['setHomePageForMcp']>>>['data']>
type MoveData = NonNullable<Awaited<ReturnType<NonNullable<PagesToolPageSource['movePageForMcp']>>>['data']>

/** The page that became home: its order → 0; none if it already was home. */
function homeChange(data: HomeData): PageChange | null {
  if (data.wasHome) return null
  return { before: { order: data.previousOrder ?? 0 }, after: { order: 0 } }
}

function stayedPut(data: MoveData): boolean {
  return data.previousParentId === data.parentId && data.previousOrder === data.order
}

/** A moved page's old → new parent/order; none if it stayed put (missing previous fields count as moved). */
function moveChange(data: MoveData): PageChange | null {
  if (stayedPut(data)) return null
  return {
    before: { parentId: data.previousParentId ?? null, order: data.previousOrder ?? null },
    after: { parentId: data.parentId, order: data.order }
  }
}
const DEFAULT_PANE_HEIGHT = 480

function roomRef(teamId: string, ctx: PagesAccess, pageId: string): PagesToolRoomRef {
  return { teamId, roomType: PAGES_ROOM_TYPE, roomId: `${PAGES_ROOM_TYPE}-${pageId}`, actorId: `mcp:${ctx.tokenId}` }
}

/** Who the open editor shows while the tools edit (#4094): one name, one colour. */
const CLAUDE_NAME = 'Claude'
const CLAUDE_COLOR = '#d97757'

/**
 * Claude's presence after `op` ran on `fragmentName`: a stable clientId per pages
 * token, and the caret at the edited block (see `caretForFragmentEdit`).
 */
function claudePresence(ctx: PagesAccess, doc: Y.Doc, name: string, op: FragmentEditOp): PagesToolPresence {
  const actorId = `mcp:${ctx.tokenId}`
  const at = caretForFragmentEdit(doc.getXmlFragment(name), op)
  return {
    clientId: seedClientId(`presence:${actorId}`),
    user: { id: actorId, name: CLAUDE_NAME, color: CLAUDE_COLOR },
    caret: at?.caret ?? null,
    fragment: name,
    block: at?.block ?? null
  }
}

/** The editor's fragment name for a locale (`fieldPrefix: 'content'`). */
function fragmentName(locale: string): string {
  return `content-${locale}`
}

function flattenText(node: TiptapNode): string {
  if (node.type === 'text') return node.text ?? ''
  return (node.content ?? []).map(flattenText).join(node.type === 'doc' ? '\n' : '')
}

function blockList(doc: { content?: TiptapNode[] }) {
  return (doc.content ?? []).map((node, index) => ({
    index,
    type: node.type,
    attrs: node.attrs ?? {},
    text: flattenText(node)
  }))
}

function parseStored(content: unknown): unknown {
  if (typeof content !== 'string') return content
  try {
    return JSON.parse(content)
  } catch {
    return null
  }
}

/**
 * A block must be a TipTap node: an object with a string `type` that is not
 * `doc`/`text` — and, when the site's catalog is known, a type its editor has
 * (Rule D). A misspelled type would be saved and break the editor.
 */
function invalidBlocks(blocks: unknown[] | undefined, deps: PagesToolDeps): string | null {
  const list = blocks ?? []
  const i = list.findIndex(block => !isTiptapElementNode(block))
  if (i !== -1) return `blocks[${i}] must be a TipTap block node: an object with a string "type" (not "doc" or "text")`
  const known = deps.catalog?.blocks.map(b => b.type) ?? []
  if (!known.length) return null
  const j = list.findIndex(block => !known.includes((block as { type: string }).type))
  if (j === -1) return null
  return `blocks[${j}] has type "${(list[j] as { type: string }).type}", which this site's editor doesn't have; it has: ${known.join(', ')}`
}

/**
 * Rule D, layouts (#5617): every `paneBlock` with a layout, at any depth
 * (walking each node's `content`), is checked with `deps.checkLayout` — the
 * same check `add_layout` runs. Returns a COPY of the blocks with each layout
 * replaced by the cleaned tree, plus the collected warnings; or the first
 * refusal as `layout refused: blocks[<path>]: …`. An empty paneBlock
 * (`layout` null / absent) is the editor's starting state and is not checked.
 */
function checkLayoutBlocks(
  blocks: unknown[] | undefined,
  deps: PagesToolDeps
): { blocks?: unknown[], warnings: string[], notes: string[], error?: string } {
  if (blocks === undefined) return { warnings: [], notes: [] }
  const acc: LayoutWalk = { warnings: [], notes: [], errors: [] }
  const cleaned = blocks.map((block, i) => walkLayoutNode(block, `blocks[${i}]`, deps, acc))
  if (acc.errors.length) return { warnings: [], notes: [], error: acc.errors[0] }
  return { blocks: cleaned, warnings: acc.warnings, notes: acc.notes }
}

/** `{ warnings }` when there are any, else nothing (the key stays absent). */
function warningsField(warnings: string[]): { warnings?: string[] } {
  return warnings.length ? { warnings } : {}
}

/** `{ notes }` when there are any, else nothing (the key stays absent, #5821). */
function notesField(notes: string[]): { notes?: string[] } {
  return notes.length ? { notes } : {}
}

function isLayoutNode(node: unknown): node is LayoutNode {
  return typeof node === 'object' && node !== null
}

/** A paneBlock's layout to check; undefined for any other node or an empty paneBlock (null / absent). */
function paneLayout(node: LayoutNode): unknown {
  if (node.type !== 'paneBlock') return undefined
  return node.attrs?.layout ?? undefined
}

interface LayoutWalk { warnings: string[], notes: string[], errors: string[] }
interface LayoutNode { type?: unknown, attrs?: Record<string, unknown>, content?: unknown }

/** One node: check its own layout (if a paneBlock has one), then its children. Returns a copy. */
function walkLayoutNode(node: unknown, path: string, deps: PagesToolDeps, acc: LayoutWalk): unknown {
  if (!isLayoutNode(node)) return node
  const out = checkPaneNode(node, path, deps, acc)
  if (!Array.isArray(out.content)) return out
  return { ...out, content: out.content.map((child, j) => walkLayoutNode(child, `${path}.content[${j}]`, deps, acc)) }
}

/** A paneBlock with a layout gets `checkLayout`; refused → `acc.errors`, else the cleaned tree. */
function checkPaneNode(node: LayoutNode, path: string, deps: PagesToolDeps, acc: LayoutWalk): LayoutNode {
  const layout = paneLayout(node)
  if (layout === undefined) return node
  const check = deps.checkLayout(layout, deps.registry)
  if (!check.tree || !check.ok) {
    acc.errors.push(`layout refused: ${path}: ${check.errors.join('; ')}`)
    return node
  }
  acc.warnings.push(...check.warnings)
  acc.notes.push(...check.notes)
  return { ...node, attrs: { ...node.attrs, layout: check.tree } }
}

/** Rule D: `blocks` or `markdown` (converted), not both. */
function resolveBlocks(args: { blocks?: unknown[], markdown?: string }): { blocks?: unknown[], error?: string } {
  if (args.markdown !== undefined && args.blocks !== undefined) return { error: 'give blocks or markdown, not both' }
  if (args.markdown !== undefined) return { blocks: markdownToBlocks(args.markdown) }
  return { blocks: args.blocks }
}

/**
 * One short layout with something chosen at a width (#5821): the chart is a button
 * below 480 px and a block from there. Valid JSON with real crouton-bookings block
 * ids; the server instructions, `add_layout` and `edit_page` carry this exact string
 * and mcpPagesDescriptions.test.ts runs it through the real check.
 */
export const LAYOUT_BREAKPOINT_EXAMPLE = '{ "renderer": "panes", "exactBreakpoints": true, "root": { "type": "split", "direction": "horizontal", "children": [{ "type": "leaf", "blockId": "bookings-locations" }, { "type": "leaf", "id": "chart", "blockId": "bookings-chart" }] }, "breakpoints": [{ "minWidth": 0, "buttons": ["chart"] }, { "minWidth": 480, "buttons": [] }] }'

/**
 * How to choose something at a width (#5821), in one sentence for `add_layout` /
 * `edit_page`, followed by the example.
 */
export const LAYOUT_WIDTHS_TEXT = 'Blocks that do not fit side by side go below each other by themselves. To choose something at a width, add `breakpoints` and always send `exactBreakpoints: true` (without it a width is rounded down to 0, 480, 720 or 960); a breakpoint counts from its `minWidth` up until a larger one sets the same field; keep `minWidth` at 960 or less; a block named in `buttons` (its pane `id` or its block id) is drawn as a button that opens the block when clicked; a breakpoint `root` repeats the same blocks, order and `id`s, only `defaultSize` may differ. '
  + `Example (the chart is a button below 480 px, a block from there): ${LAYOUT_BREAKPOINT_EXAMPLE}`

/**
 * The common blocks, named in the `create_page` / `edit_page` descriptions so
 * Claude needs no code (#4613). Every block and field here exists in
 * crouton-pages' `blockRegistry` (mcpPagesDescriptions.test.ts). The full list,
 * with package blocks, is `list_page_options` (#4606).
 */
export const COMMON_BLOCKS_TEXT = 'Common blocks: paragraph, heading {level 1-6}, bulletList / orderedList > listItem > paragraph, blockquote, codeBlock, horizontalRule, '
  + 'imageBlock {src, alt, caption, width: full|large|medium|small}, '
  + 'videoBlock {src, caption, width: full|large|medium|small, autoplay, loop, muted, controls}, '
  + 'embedBlock {url, height: 300|400|550|720, caption}. '
  + 'imageBlock.src may be an external https URL: it is stored as a link, not a copy (same as the editor\'s "Paste URL").'

/** What `markdown` accepts, for the input descriptions. */
export const MARKDOWN_INPUT_TEXT = 'Markdown text instead of blocks: headings, paragraphs, nested lists, bold/italic/links (incl. mailto:), line breaks, quotes, code, images (![alt](https://… "caption") become imageBlock). Give blocks or markdown, not both.'

/**
 * Seed the locale from the stored page when the live fragment is empty — the
 * same deterministic seed the editor runs (#3983), so the two merge into one
 * copy — then apply the edit.
 */
function seedEmptyLocale(doc: Y.Doc, name: string, stored: unknown, unreadable: boolean): void {
  if (hasFragmentContent(doc.getXmlFragment(name))) return
  // Seeding would drop the stored HTML and the edit would replace it (#5729): refuse, write nothing, send no presence.
  if (unreadable) throw new Error(UNREADABLE_PAGE_NOTE)
  seedFromStored(doc, name, stored)
}

function seedFromStored(doc: Y.Doc, name: string, stored: unknown): void {
  const fragment = doc.getXmlFragment(name)
  if (fragment.length > 0) fragment.delete(0, fragment.length)
  const content = parseStored(stored)
  if (content) seedYFragment(doc, name, content)
}

/**
 * `beforeEdit` sees the live fragment after the seed and before the edit (#6149: the
 * old blocks of a replace, no second room read); `extra` is read after the edit, so it
 * can carry what `beforeEdit` saw.
 */
async function editLive(
  page: PageContext,
  op: FragmentEditOp,
  deps: PagesToolDeps,
  extra: () => Record<string, unknown>,
  beforeEdit?: (fragment: Y.XmlFragment) => void
): Promise<PagesToolResult> {
  const { ctx, teamId, pageId, locale, stored, unreadable } = page
  const name = fragmentName(locale)
  const out = await deps.room.updateCollabRoomDoc(roomRef(teamId, ctx, pageId), (doc) => {
    seedEmptyLocale(doc, name, stored, unreadable)
    beforeEdit?.(doc.getXmlFragment(name))
    editYFragment(doc.getXmlFragment(name), op)
  }, { presence: doc => claudePresence(ctx, doc, name, op) })
  if (out.error || !out.doc) return fail(out.error ?? 'live edit failed')
  return ok({
    blocks: blockList(yFragmentToTiptap(out.doc.getXmlFragment(name))),
    ...extra(),
    note: 'Changed in the open editor. The owner reviews and clicks Save, or call save_page if they asked you to save.'
  })
}

interface PageContext {
  ctx: PagesAccess
  /** The team the call named, already checked with `canEditPages`. */
  teamId: string
  pageId: string
  locale: string
  /** The saved content of that locale (seed source). */
  stored: unknown
  /** The saved text is not in the editor's format (stored HTML / plain text, #5697). */
  unreadable: boolean
}

/**
 * Rule A, team side: no ctx → refused; the named team must exist and the user
 * must pass `canEditPages` — else refused before any page or room dep is called.
 */
async function withTeam(
  ctx: PagesAccess | undefined,
  team: string | undefined,
  deps: PagesToolDeps,
  run: (ctx: PagesAccess, teamId: string) => Promise<PagesToolResult>
): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  if (typeof team !== 'string' || !team) return fail(TEAM_NO_ACCESS_ERROR)
  const found = await deps.teams.findTeam(team)
  if (!found) return fail(TEAM_NO_ACCESS_ERROR)
  if (!(await deps.teams.canEditPages(found.id, ctx.userId))) return fail(TEAM_NO_ACCESS_ERROR)
  return run(ctx, found.id)
}

/**
 * Rule A gate shared by every page tool: the team check (`withTeam`), then the
 * page must exist in THAT team (else `page not found`) before `run` may touch any room.
 */
async function withPage(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, locale: string },
  deps: PagesToolDeps,
  run: (page: PageContext) => Promise<PagesToolResult>
): Promise<PagesToolResult> {
  return withTeam(ctx, args.team, deps, async (access, teamId) => {
    const stored = await deps.pages.getStoredPageContentForMcp(teamId, args.pageId, args.locale)
    if (!stored) return fail(PAGE_NOT_FOUND_ERROR)
    return run({ ctx: access, teamId, pageId: args.pageId, locale: args.locale, stored: stored.content, unreadable: stored.unreadable === true })
  })
}

// ─── tools ──────────────────────────────────────────────────────────────────

/** The signed-in user's teams, each with whether they may edit its pages. */
export async function listTeamsTool(ctx: PagesAccess | undefined, deps: PagesToolDeps): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  const teams = await deps.teams.listUserTeams(ctx.userId)
  const rows = await Promise.all(teams.map(async team => ({
    id: team.id,
    slug: team.slug,
    name: team.name,
    role: team.role,
    canEditPages: await deps.teams.canEditPages(team.id, ctx.userId)
  })))
  return ok(rows)
}

export async function listPagesTool(
  ctx: PagesAccess | undefined,
  args: { team: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withTeam(ctx, args.team, deps, async (_access, teamId) => ok(await deps.pages.listTeamPagesForMcp(teamId)))
}

export async function readPageTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, locale: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withPage(ctx, args, deps, async ({ ctx: access, teamId, pageId, locale, stored, unreadable }) => {
    const live = await deps.room.readCollabRoomDoc(roomRef(teamId, access, pageId))
    const fragment = live.doc?.getXmlFragment(fragmentName(locale))
    if (fragment && hasFragmentContent(fragment)) {
      const doc = yFragmentToTiptap(fragment)
      return ok({ source: 'live', blocks: blockList(doc), doc })
    }
    return ok({ ...storedAnswer(stored, unreadable), ...(live.error ? { liveError: live.error } : {}) })
  })
}

/** read_page's answer from the saved page; the flag, not `stored === null`, because plain text like "2024" parses to a number (#5729). */
function storedAnswer(stored: unknown, unreadable: boolean): Record<string, unknown> {
  if (unreadable) return { source: 'stored', blocks: [], doc: { type: 'doc', content: [] }, note: UNREADABLE_PAGE_NOTE }
  const doc = (parseStored(stored) as { content?: TiptapNode[] } | null) ?? { type: 'doc', content: [] }
  return { source: 'stored', blocks: blockList(doc), doc }
}

export async function editPageTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, locale: string, action: FragmentEditOp['action'], index: number, count?: number, blocks?: unknown[], markdown?: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withPage(ctx, args, deps, async (page) => {
    const { blocks, error } = resolveBlocks(args)
    if (error) return fail(error)
    const bad = invalidBlocks(blocks, deps)
    if (bad) return fail(bad)
    const layouts = checkLayoutBlocks(blocks, deps)
    if (layouts.error) return fail(layouts.error)
    const replaced = replaceCapture(args, deps, layouts.blocks)
    const extra = () => ({ ...warningsField([...layouts.warnings, ...replaced.lines()]), ...notesField(layouts.notes) })
    return editLive(page, { action: args.action, index: args.index, count: args.count, blocks: layouts.blocks }, deps, extra, replaced.beforeEdit)
  })
}

/**
 * #6149: on `replace` (when `deps.newlyStacked` is set), `beforeEdit` keeps the live blocks
 * the edit replaces and `lines()` compares their layouts with the new ones.
 */
function replaceCapture(
  args: { action: FragmentEditOp['action'], index: number, count?: number },
  deps: PagesToolDeps,
  blocks: unknown[] | undefined
): { beforeEdit?: (fragment: Y.XmlFragment) => void, lines: () => string[] } {
  const compare = deps.newlyStacked
  if (args.action !== 'replace' || !compare) return { lines: () => [] }
  const now = blocks ?? []
  let old: unknown[] = []
  return {
    beforeEdit: (fragment) => {
      old = fragmentBlocks(fragment).slice(args.index, args.index + (args.count ?? now.length))
    },
    lines: () => replacedLayoutPairs(old, now).flatMap(([was, is]) => compare(was, is, deps.registry))
  }
}

function fragmentBlocks(fragment: Y.XmlFragment): TiptapNode[] {
  return yFragmentToTiptap(fragment).content ?? []
}

/**
 * #6149: the old and new layouts of an `edit_page replace`, top-level `paneBlock`s only,
 * paired by `attrs.blockId`; with no such match, the one old and one new layout when
 * exactly one of each is involved (`add_layout` stores a layout block without `blockId`).
 */
function replacedLayoutPairs(old: unknown[], now: unknown[]): Array<[unknown, unknown]> {
  const was = layoutPanes(old)
  const is = layoutPanes(now)
  const byId = is.flatMap(n => pairById(n, was))
  if (byId.length) return byId
  return was.length === 1 && is.length === 1 ? [[paneLayout(was[0]!), paneLayout(is[0]!)]] : []
}

/** The paneBlocks that carry a layout. */
function layoutPanes(list: unknown[]): LayoutNode[] {
  return list.filter((b): b is LayoutNode => isLayoutNode(b) && paneLayout(b) !== undefined)
}

function paneBlockId(node: LayoutNode): string | undefined {
  const id = node.attrs?.blockId
  return typeof id === 'string' && id ? id : undefined
}

/** `[old layout, new layout]` when an old paneBlock has `n`'s block id, else nothing. */
function pairById(n: LayoutNode, was: LayoutNode[]): Array<[unknown, unknown]> {
  const id = paneBlockId(n)
  const o = id ? was.find(b => paneBlockId(b) === id) : undefined
  return o ? [[paneLayout(o), paneLayout(n)]] : []
}

/** Reads only the app's block registry (no team data): needs access, no `team` argument. */
export function listLayoutBlocksTool(ctx: PagesAccess | undefined, deps: PagesToolDeps): PagesToolResult {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  return ok(Object.values(deps.registry ?? {}).map(b => ({
    id: b.id,
    name: b.name,
    description: b.description ?? '',
    minWidth: b.minWidth ?? 0,
    minHeight: b.minHeight ?? 0,
    sizing: b.sizing ?? null,
    config: (b.configSchema ?? []).map(f => f.name)
  })))
}

/**
 * The page types and editor blocks this site offers (#4606), each with name,
 * description and fields. Reads only app registries (no team data): needs
 * access, no `team` argument.
 */
export function listPageOptionsTool(ctx: PagesAccess | undefined, deps: PagesToolDeps): PagesToolResult {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  const catalog = deps.catalog ?? { pageTypes: [], blocks: [] }
  return ok({
    pageTypes: catalog.pageTypes,
    blocks: catalog.blocks,
    note: 'Use a page type id as create_page `pageType`. Put a block\'s `example` (with your attrs filled in from its fields) in create_page / edit_page `blocks`. Blocks with `useTool` are placed with that tool. To change one already on the page (e.g. a paneBlock layout), read_page then edit_page replace it.'
  })
}

const NEVER_PUBLISH_ERROR = 'create_page never publishes: leave status/publishedAt out, publish in the Pages admin'

/**
 * Rule C: a new page in the team, always a draft. Refusals write nothing:
 * status/publishedAt given, no access (Rule A), not the default locale, an
 * unknown pageType, invalid blocks, an unknown parent, a slug already used.
 */
export async function createPageTool(
  ctx: PagesAccess | undefined,
  args: PagesToolCreateInput & { team: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  const raw = args as { status?: unknown, publishedAt?: unknown }
  if (raw.status !== undefined || raw.publishedAt !== undefined) return fail(NEVER_PUBLISH_ERROR)
  return withTeam(ctx, args.team, deps, async (access, teamId) => {
    const prep = prepareCreateInput(args, deps)
    if (prep.error !== undefined) return fail(prep.error)
    const out = await deps.pages.createPageForMcp(teamId, access.userId, prep.input)
    if (!out.data) return fail(createErrorMessage(out.error, args.slug))
    await signalPagesChanged(deps, teamId)
    await recordPageActivity(deps, {
      teamId,
      operation: 'create',
      itemId: out.data.pageId,
      after: { id: out.data.pageId, title: args.title, slug: args.slug, status: 'draft' },
      userId: access.userId,
      consentId: access.tokenId
    })
    return ok({
      pageId: out.data.pageId,
      status: 'draft',
      ...warningsField(prep.warnings),
      ...notesField(prep.notes),
      note: 'Created as a draft. Nothing is public until someone publishes it in the Pages admin.'
    })
  })
}

/**
 * `create_page`'s input, checked before anything is written: blocks or markdown
 * (Rule D), locale / page type / block types, then every paneBlock layout (#5617).
 */
function prepareCreateInput(
  args: PagesToolCreateInput & { team: string },
  deps: PagesToolDeps
): { error: string } | { error?: undefined, input: PagesToolCreateInput, warnings: string[], notes: string[] } {
  const { blocks, error } = resolveBlocks(args)
  const refused = error ?? createInputRefusal(args, blocks, deps)
  if (refused) return { error: refused }
  const layouts = checkLayoutBlocks(blocks, deps)
  if (layouts.error) return { error: layouts.error }
  return { input: createInputFrom(args, layouts.blocks), warnings: layouts.warnings, notes: layouts.notes }
}

/** The page source's input: the args without team / markdown, with the checked blocks. */
function createInputFrom(args: PagesToolCreateInput & { team: string }, blocks: unknown[] | undefined): PagesToolCreateInput {
  const { team: _team, markdown: _markdown, blocks: _blocks, ...rest } = args
  return blocks === undefined ? rest : { ...rest, blocks }
}

/** The input checks that need the app (locale, page type) plus the blocks check; null = fine. */
function createInputRefusal(args: PagesToolCreateInput, blocks: unknown[] | undefined, deps: PagesToolDeps): string | null {
  if (args.locale !== deps.defaultLocale) {
    return `create the page in the default locale "${deps.defaultLocale}" first; add other locales with edit_page`
  }
  if (args.pageType !== undefined && !deps.pageTypes.includes(args.pageType)) {
    return `unknown pageType "${args.pageType}"; known: ${deps.pageTypes.join(', ')}`
  }
  return invalidBlocks(blocks, deps)
}

function createErrorMessage(error: 'parent_not_found' | 'slug_taken' | null, slug: string): string {
  if (error === 'parent_not_found') return 'parent page not found'
  if (error === 'slug_taken') return `slug "${slug}" is already used in this team`
  return 'page not created'
}

const NOT_ROOT_ERROR = 'only a top-level page can be the home page — move it to the top level in the Pages admin'

/**
 * Make a top-level page the team's home page (#4613): the home page is the
 * published top-level page with the lowest `order`, so this puts the page first.
 * Writes only the order (crouton-pages `setHomePageForMcp`); never publishes.
 */
export async function setHomePageTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withTeam(ctx, args.team, deps, async (access, teamId) => {
    if (!deps.pages.setHomePageForMcp) return fail('set_home_page is not available on this site')
    const out = await deps.pages.setHomePageForMcp(teamId, args.pageId)
    if (!out.data) return fail(out.error === 'not_root' ? NOT_ROOT_ERROR : PAGE_NOT_FOUND_ERROR)
    await signalPagesChanged(deps, teamId)
    // One entry for the page that became home — never one per renumbered page
    await recordPageUpdate(deps, teamId, access, out.data.pageId, homeChange(out.data))
    const draft = out.data.status !== 'published'
    return ok({
      pageId: out.data.pageId,
      homePage: true,
      note: 'This page is now first among the top-level pages, so it is the team\'s home page ("/").'
        + (draft ? ' It is still a draft: it becomes "/" once the owner publishes it.' : '')
    })
  })
}

/** What `update_page_settings` / `move_page` tell the owner (#4194): an older editor's Save overwrites. */
export const RELOAD_NOTE = 'Saved. If this page is open in the Pages editor, reload it before clicking Save there — a Save from an editor opened earlier writes the old settings back.'

const SETTINGS_NEVER_PUBLISH_ERROR = 'update_page_settings never publishes or unpublishes: leave status/publishedAt out, publish in the Pages admin'
const SETTING_KEYS = ['pageType', 'visibility', 'showInNavigation', 'layout', 'seoTitle', 'seoDescription', 'ogImage', 'robots', 'config'] as const

/**
 * Change an existing page's settings and per-locale title / slug / SEO (#4194).
 * Refusals write nothing: status/publishedAt given (before the team check, like
 * create_page), no access (Rule A), an unknown pageType, nothing to change, a page
 * not in this team, a slug another page already uses.
 */
export async function updatePageSettingsTool(
  ctx: PagesAccess | undefined,
  args: PagesToolSettingsInput & { team: string, pageId: string },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  if (asksToPublish(args)) return fail(SETTINGS_NEVER_PUBLISH_ERROR)
  return withTeam(ctx, args.team, deps, (access, teamId) => saveSettings(access, teamId, args, deps))
}

type SettingsArgs = PagesToolSettingsInput & { pageId: string }
type SettingsOutcome = Awaited<ReturnType<NonNullable<PagesToolPageSource['updatePageSettingsForMcp']>>>

function asksToPublish(args: object): boolean {
  const raw = args as { status?: unknown, publishedAt?: unknown }
  return raw.status !== undefined || raw.publishedAt !== undefined
}

async function saveSettings(access: PagesAccess, teamId: string, args: SettingsArgs, deps: PagesToolDeps): Promise<PagesToolResult> {
  const input = settingsInput(args)
  const changed = changedKeys(input)
  const refused = settingsRefusal(args, changed, deps)
  if (refused) return fail(refused)
  if (!deps.pages.updatePageSettingsForMcp) return fail('update_page_settings is not available on this site')
  const out = await deps.pages.updatePageSettingsForMcp(teamId, access.userId, args.pageId, input)
  if (!out.data) return fail(settingsErrorMessage(out))
  await recordPageUpdate(deps, teamId, access, out.data.pageId, out.data)
  return ok({ pageId: out.data.pageId, status: out.data.status, changed, note: RELOAD_NOTE })
}

function hasValue(patch: PagesToolTranslationPatch | undefined): boolean {
  return Object.values(patch ?? {}).some(v => v !== undefined)
}

/** Only the given settings and the locales with something given. */
function settingsInput(args: SettingsArgs): PagesToolSettingsInput {
  const input = Object.fromEntries(SETTING_KEYS.filter(k => args[k] !== undefined).map(k => [k, args[k]])) as PagesToolSettingsInput
  const locales = Object.entries(args.translations ?? {}).filter(([, patch]) => hasValue(patch))
  if (locales.length) input.translations = Object.fromEntries(locales)
  return input
}

function changedKeys(input: PagesToolSettingsInput): string[] {
  const settings = Object.keys(input).filter(k => k !== 'translations')
  return [...settings, ...Object.keys(input.translations ?? {}).map(locale => `translations.${locale}`)]
}

function settingsRefusal(args: SettingsArgs, changed: string[], deps: PagesToolDeps): string | null {
  if (!changed.length) return 'nothing to change: give at least one setting or translation'
  if (args.pageType === undefined || deps.pageTypes.includes(args.pageType)) return null
  return `unknown pageType "${args.pageType}"; known: ${deps.pageTypes.join(', ')}`
}

function settingsErrorMessage(out: SettingsOutcome): string {
  if (out.error !== 'slug_taken') return PAGE_NOT_FOUND_ERROR
  const clash = out.slug ?? { locale: '?', slug: '?' }
  return `slug "${clash.slug}" is already used by another page here (${clash.locale})`
}

const NOTHING_TO_SAVE = 'nothing to save'

/**
 * Save the page's live text into the saved page (#5108), for the given languages
 * or every language the page or the site has — only those with live text. Refusals
 * and "nothing to save" write nothing: no access (Rule A), a page not in this team
 * (checked before any room read), no live text, or text equal to the saved text.
 * Content only; never publishes.
 */
export async function savePageTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, locales?: string[] },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withTeam(ctx, args.team, deps, async (access, teamId) => {
    const stored = await deps.pages.getStoredPageContentForMcp(teamId, args.pageId, deps.defaultLocale)
    if (!stored) return fail(PAGE_NOT_FOUND_ERROR)
    const candidates = args.locales ?? await pageAndSiteLocales(deps, teamId, args.pageId)
    const live = await deps.room.readCollabRoomDoc(roomRef(teamId, access, args.pageId))
    const contents = liveContents(live.doc, candidates)
    if (!Object.keys(contents).length) return ok({ saved: [], note: NOTHING_TO_SAVE })
    return saveContents(access, teamId, args.pageId, contents, deps)
  })
}

/** Write the live docs through the page source, then one Activité entry when anything was saved. */
async function saveContents(access: PagesAccess, teamId: string, pageId: string, contents: Record<string, TiptapDoc>, deps: PagesToolDeps): Promise<PagesToolResult> {
  if (!deps.pages.savePageContentForMcp) return fail('saving is not available on this site')
  const out = await deps.pages.savePageContentForMcp(teamId, access.userId, pageId, contents)
  if (!out.data) return fail(PAGE_NOT_FOUND_ERROR)
  if (!out.data.saved.length) return ok({ saved: [], note: NOTHING_TO_SAVE })
  const { before, after, metadata } = out.data
  await recordPageUpdate(deps, teamId, access, out.data.pageId, { before, after, metadata })
  return ok({ pageId: out.data.pageId, saved: out.data.saved, note: RELOAD_NOTE })
}

/** The page's translation languages plus the site's languages, once each. */
async function pageAndSiteLocales(deps: PagesToolDeps, teamId: string, pageId: string): Promise<string[]> {
  const pages = await deps.pages.listTeamPagesForMcp(teamId) as Array<{ id?: string, translations?: Record<string, unknown> }>
  const page = pages.find(p => p?.id === pageId)
  return [...new Set([...Object.keys(page?.translations ?? {}), ...(deps.supportedLocales ?? [])])]
}

/** Each candidate language whose live fragment has content, as TipTap JSON (the editor's own conversion). */
function liveContents(doc: Y.Doc | null, locales: string[]): Record<string, TiptapDoc> {
  const out: Record<string, TiptapDoc> = {}
  if (!doc) return out
  for (const locale of locales) {
    const fragment = doc.getXmlFragment(fragmentName(locale))
    if (hasFragmentContent(fragment)) out[locale] = yFragmentToTiptap(fragment)
  }
  return out
}

const MOVE_ERRORS: Record<string, string> = {
  parent_not_found: 'parent page not found',
  into_own_subpage: 'a page can\'t be moved under itself or one of its own subpages'
}

/**
 * Move a page (with its subpages) under another page or to the top level, at a
 * position among its new siblings (#4194). Refusals write nothing: no access
 * (Rule A), a page or parent not in this team, a parent that is the page itself
 * or one of its subpages.
 */
export async function movePageTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, parentId: string | null, order: number },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withTeam(ctx, args.team, deps, async (access, teamId) => {
    if (!deps.pages.movePageForMcp) return fail('move_page is not available on this site')
    const out = await deps.pages.movePageForMcp(teamId, access.userId, args.pageId, args.parentId, args.order)
    if (!out.data) return fail(MOVE_ERRORS[String(out.error)] ?? PAGE_NOT_FOUND_ERROR)
    await recordPageUpdate(deps, teamId, access, out.data.pageId, moveChange(out.data))
    return ok({ pageId: out.data.pageId, parentId: out.data.parentId, order: out.data.order, note: RELOAD_NOTE })
  })
}

export async function addLayoutTool(
  ctx: PagesAccess | undefined,
  args: { team: string, pageId: string, locale: string, index: number, layout: unknown, height?: number },
  deps: PagesToolDeps
): Promise<PagesToolResult> {
  return withPage(ctx, args, deps, async (page) => {
    const check = deps.checkLayout(args.layout, deps.registry)
    if (!check.ok || !check.tree) return fail(`layout refused: ${check.errors.join('; ')}`)
    const paneBlock = { type: 'paneBlock', attrs: { layout: check.tree, height: args.height ?? DEFAULT_PANE_HEIGHT } }
    return editLive(page, { action: 'insert', index: args.index, blocks: [paneBlock] }, deps, () => ({ warnings: check.warnings, ...notesField(check.notes) }))
  })
}
