# CLAUDE.md - @fyit/crouton-pages

## Package Purpose

CMS-like page management system for Nuxt Crouton. Provides:
- Page types from app packages (Bookings, Sales, etc.)
- Tree/sortable layout for page ordering in admin
- Public page rendering at `/[team]/[slug]`
- Regular pages with rich text editor content
- App-specific page types (e.g., Booking Calendar)
- **Custom domain support** with automatic team resolution

## Key Files

| File | Purpose |
|------|---------|
| `app/composables/usePageTypes.ts` | Aggregate page types from apps + publishable collections |
| `app/composables/useDomainContext.ts` | Custom domain detection and context |
| `app/composables/useNavigation.ts` | Build navigation from published pages (nested slug paths) |
| `app/composables/usePageLink.ts` | Resolve a page id → canonical public URL; page list for pickers; `ready` resolves once the page list has loaded (await it in an async setup to draw links on the server) |
| `app/plugins/route-locale.ts` | Sets the i18n locale from the address's `[locale]` param during startup (server-only `i18n:beforeLocaleSwitch`, once per request), so `<html lang>`, the menu and labels are in that language in the server HTML; a global middleware does the same on client navigation (#4417). Decided by `app/utils/route-locale.ts` (`localeFromRoute`), tested in `test/route-locale.test.ts` and `e2e/public-locale.smoke.spec.ts` |
| `app/utils/page-path.ts` | Shared nested-URL builder (`buildSlugPath`, `buildPagePath`, `buildBinderBasePath`, `buildBinderItemPath`, `binderListSlug`) — single source of truth |
| `app/utils/page-filters.ts` | Workspace sidebar list filters (#4640): `defaultPageFilters`, `countActivePageFilters` (filter groups changed from the default), `matchesPageFilters` (archived never shows; groups: status, visibility — empty/unknown counts as public —, language `'all'` or a locale with a title); `countPagesByValue` (per-option page counts over non-archived pages, never narrowed by other filters — the Filters panel row counts, #5242). Feeds `CroutonFilterButton`. |
| `app/utils/admin-menu.ts` | `buildAdminMenuGroups()` — the nav pill's "Manage site" groups (Dashboard · Team · Collections · one per `adminNav.topLevel` collection · one per app). Pages comes from this package's `adminRoutes` (`/workspace`), never hand-written (#4541). Tested in `test/admin-menu.test.ts` |
| `app/composables/usePageBlocks.ts` | Block manipulation utilities |
| `app/composables/useFooterPage.ts` | Fetch singleton footer page for current team |
| `app/composables/useNavPill.ts` | `useCroutonNavPill()` — the **floating-nav action slot**. A shared-state registry (`crouton:navPillActions`, same cross-layer decoupling as `crouton:themePreferenceItems`) any package pushes icon buttons into: `register(action)` → unregister fn; `visibleActions` (filtered by reactive `show`, `order`-sorted). Register **client-side** (actions carry functions — not SSR-serializable). `Nav.vue` renders them in both pills; the pages package is the first consumer (the edit-page pencil, registered in `PublicPage.vue`) |
| `app/composables/usePublicEditPanel.ts` | `usePublicEditPanelOpen()` — true while a public-page edit panel is open (crouton form panel other than a block panel, or the page drawer `pageEditing`). Read by `layouts/public.vue` (mounts the status bar) and `Nav.vue` (pill `floating-status` off) so exactly one shows messages (#5685). Tested in `test/public-status-bar.test.ts`. |
| `app/composables/usePagesUnsaved.ts` | Set of page ids with unsaved live text from `GET pages-unsaved`; asks only when `public.collabWorkerUrl` is set (or dev) and a team is known; failure/`unavailable`/404 → empty set + one console.warn, no toast; late answers dropped; cleared on team change; `resetTick` bumped by the editor after a reset; binds `useTeamContext`/`useRuntimeConfig` once at setup, never inside `refresh` (#5891, `test/use-pages-unsaved.test.ts`) |
| `tests/nuxt-ui/phone-menu.test.ts` | The phone menu of `Nav.vue` with real Nuxt UI and a real vue-router (sub-pages fold open, links close the menu, current page marked) (#5738). Own config `tests/nuxt-ui/vitest.config.ts` (`@nuxt/ui/vite`), listed in the root vitest `projects` and run by the package `test` script. |
| `app/components/PublicPage.vue` | `CroutonPagesPublicPage` - The one public-page renderer (fetch, SEO, layout, inline edit; on a binder item page the nav pencil opens the item's record form instead, #4409; redirects a binder item to its own address (302) and points its canonical/hreflang at the item under its main binder (`meta.mainPaths`, #5594), else at its own address, #5377; on a binder item route (`config.binderItemId`) it leaves title/description/og/twitter to `CollectionBinderRenderer`, which sets them from the item, #4421) shared by `[team]/[locale]/[...slug].vue` and, when `hideLocaleInUrl` is on, `[team]/[...slug].vue`. Takes the page's `locale` as a prop; the routes own their meta; a draft (only `pages:edit` callers receive one) shows `CroutonPagesDraftBar` |
| `app/components/DraftBar.vue` | `CroutonPagesDraftBar` — the « Brouillon » bar `PublicPage.vue` shows on a draft (only `pages:edit` callers ever receive one): Modifier opens the inline editor, Publier asks then PATCHes `status: 'published'`; robots for a draft come from `app/utils/page-robots.ts` (noindex), the SSR document is `private, no-store` (#5383). Tested in `test/draft-bar.test.ts`. |
| `app/components/Renderer.vue` | `CroutonPagesRenderer` - Renders page based on type |
| `app/components/CollectionPageRenderer.vue` | `CroutonPagesCollectionPageRenderer` - Bridge for publishable collection pages |
| `app/components/ItemFallback.vue` | `CroutonPagesItemFallback` - Visitor view of a binder or publishable item with no `{Name}Detail`: back link (binder), title, subtitle, image from `useDisplayConfig`, then every `blocks` field in schema order (block or old-HTML renderer, empty texts skipped, #4440), all read with `tContent`; no edit button, no other fields (#5452) |
| `app/components/RegularContent.vue` | `CroutonPagesRegularContent` - Rich text content display |
| `app/components/BlockContent.vue` | `CroutonPagesBlockContent` - Block-based content display. **Lazy-resolves every block renderer** (`getLazyBlockComponent` → `Lazy{Name}`) so each renderer is a per-block code-split chunk, loaded only when a page contains that block type; SSR markup is preserved (async components resolve server-side, so first paint/LCP is unaffected). Native TipTap nodes other than heading/paragraph (lists, quote, code block, divider) render via `app/utils/block-html.ts` (`blockHtmlRenderers`, sanitized); `test/editor-toolbar-coverage.test.ts` fails if a kind in crouton-editor's `blockTypesGroup` has no public renderer (#4437); headings bind `:innerHTML` (not `v-html`) because Vue's server compile drops `v-html` on a dynamic `<component>` — `test/block-content-ssr.test.ts` (#5651). `headerMedia` prop: the first image block runs full width behind the nav (`config.headerMedia`, offset from `--crouton-top-offset` published by `layouts/public.vue`; passed by `Renderer.vue`); `mediaTextBlock` children render through BlockContent recursively (`childProps` passes `blocks` to that renderer only). |
| `app/components/Footer.vue` | `CroutonPagesFooter` - Self-contained footer for layouts (uses UFooter) |
| `app/components/FooterRenderer.vue` | `CroutonPagesFooterRenderer` - Footer page renderer (used by Renderer.vue) |
| `app/components/Workspace/Editor.vue` | `CroutonPagesWorkspaceEditor` — the page editor. **Mobile-first tabbed layout (#307):** one consolidated toolbar (`CroutonPagesEditorToolbar`) holding the language menu (the **shared editing locale drives every tab's translatable fields**) and the **Content / Settings / SEO** tabs, a bare `CroutonTabs` (`:bar="false"`, look from `croutonTabs.variant`; each label carries `data-review="editor-tab-<id>"`; the underline sits on the toolbar's `border-b`, #5139) (#4608: Content first; an existing page opens on Content, a new page opens on Settings where its empty required title/slug live — order + default in `app/utils/editor-tabs.ts`). Title/slug + block content use `CroutonI18nInput` in **tabs layout with `active-locale` + `hide-locale-switcher`** (the language bar is the single switcher). SEO is translatable (follows the bar); SEO-title placeholder = the live page title; an AI "Generate" button (gated on `hasApp('ai')`) drafts the description via `/api/ai/generate-seo`. Emits `back` (mobile slideover dismiss). Inside `CroutonWorkspaceLayout` it asks before you leave a saved page with unsaved Settings/SEO/title/slug, or with unsaved text on sites without co-editing (`pageLeaveHasChanges` in `app/utils/page-unsaved.ts`, via crouton-core's `useWorkspaceLeaveGuard`): picking another page, « + », back, the phone slide-over, a menu link, a team switch; Enregistrer et continuer submits the form and goes on only if nothing is left unsaved; the public edit drawer doesn't ask (#5740); a new page asks too once anything was typed (title, settings, or text in any language — on every site, also with co-editing), its ✕ included; there « Enregistrer et continuer » creates the page without opening it and goes where you tapped, the Save button still opens it; the grey row clears when the layout leaves create mode or on route leave (`newPageHasChanges`, `emitsSaveAfterSubmit`, `submitForLeave`, `ghostRowCleared` in `app/utils/page-unsaved.ts`; `usePageRecord().isNewPageChanged`, #5775). With Activité installed (`hasApp('events')`), the toolbar's ⋯ holds **History** (emits `show-history`); one plain Save (solid primary when unsaved, neutral outline otherwise, always clickable) carries a `UChip` warning dot while unsaved (toolbar `unsaved` prop: live content, or settings, see below) — the only "not saved yet" place (#5196). History opens a right `USlideover`: an **unsaved card** on top (`CroutonPagesEditorUnsavedCard`, `Editor/UnsavedCard.vue`, fed by `listPageUnsavedChanges` in `app/utils/page-unsaved.ts`: changed field + locale, old → new for title/slug/seoTitle, Save + **Reset to last save** (confirm modal)) above `<CroutonActivityItemHistory collection-name="pagesPages" :item-id>` (#4935), whose lines name the fields each save changed (« Titre FR » « old » → « new », « Contenu FR ») from `metadata.fields` via its `line-changes` prop (`historyLineChanges`, `app/utils/page-history.ts`; malformed or missing → the plain line, #5798), refreshed after each save plus one retry 1 s later, since the Activité row lands after the reply (#5025). Text saves with a kept copy (`metadata.versions`) get **Restaurer cette version** (update mode, collab connected, block editor, `pages:edit`) through the History's `item-actions` slot: a confirm fetches the copy and shows it rendered like the Aperçu tab (`CroutonPagesEditorPreviewFrame` + `contentPreviewPage(content)`, read-only, 50vh box) (gone or unparseable → «plus disponible», same as saved → «déjà le texte enregistré», no Restaurer), then switches to Content and that language and puts it in the editor as an unsaved change via `setContentJson(locale, json, true)`. It never saves; the unsaved card labels it «version du … restaurée» until Save or Reset (`app/utils/page-restore.ts`; buttons `CroutonPagesEditorRestoreVersionButtons`, confirm `CroutonPagesEditorRestoreVersionModal` in `Editor/`, #5070); both confirms are mounted only while open (`v-if`), so they teleport after History and the phone ⋯ sheet and open on top (#5760). Without Activité, Save keeps the chip and an arrow with only Reset to last save (`Editor/SaveSplitButton.vue`). A new page shows a plain Create button, so no History item. Unsaved = with co-editing, the live copy of the editing locale differs from the saved content (`app/utils/page-unsaved.ts`, baseline `usePageRecord().savedContent(locale)` (a stored HTML baseline is converted with the editor's schema first, `savedForCompare`, #5660)); without co-editing (`collabLocalizedContent` null), any language's `translations[loc].content` differs from its saved content (`unsavedContentLocales`, baseline `usePageRecord().savedContents`, stored HTML compared as text via `contentChanged`; the card names each changed language) (#5669), **or** a Settings/SEO/toolbar field (per-locale title, slug, seoTitle, seoDescription; pageType, parentId, showInNavigation, layout, the whole `config` (missing/null/''/false and the editor default `sortOrder: 'asc'` count as empty; named keys get their own label, the rest one « Page Settings » entry, labels in `PAGE_UNSAVED_FIELD_LABELS`), ogImage, robots, status, visibility) differs from the snapshot `usePageRecord` takes from `state` on load and after a save (`isPageSettingsUnsaved` in `app/utils/page-unsaved.ts`, exposed as `isSettingsUnsaved`; `usePageRecord` also returns the `savedSettings` snapshot; the settings part also works without collab) (#5009). Saving an existing page sends only the settings that differ from that snapshot (text always, never `publishedAt`; a slug made up from the unchanged title counts as unchanged; a page loaded without `translations` sends everything), so a save never undoes a setting saved from another window (`keepChangedPageData`, `app/utils/page-submit-changes.ts`, #5691). Reset to last save puts every listed settings field back from the snapshot (`restoreSettings()`, all locales, form only; `config` is replaced by a fresh copy of the saved one (keys added since are removed), the binder's half-made Show choice is cleared, and the item picker does not autofill on a Reset), and, only when the content was unsaved and collab is present, POSTs `/api/teams/[id]/pages/[pageId]/discard-live` (`server-collab/`, registered by `server-collab/module.ts` only when crouton-collab is a layer), which resets that locale's live room to the saved version and never writes the record (#4743); for a page whose saved text is not in the editor format (stored HTML) the route answers 409 with that text and changes nothing, and the editor converts it with `toEditorDoc` and puts it back with `setContentJson(locale, doc, true)` (can't convert or no schema → « reset failed », nothing changed) (`app/utils/page-reset.ts`, #5697); with unsaved live content the settings go back only after the text did (a failed reset changes nothing, settings included); without co-editing it also puts back every language's content from the last save (`usePageRecord().restoreContent()`, #5669); with unsaved content and the live connection gone it shows « reset failed » and changes nothing, settings included (`throwAwayAction` in `app/utils/live-copy.ts`, #5620). Mount it with a per-page `key` (or inside a keyed wrapper like the public edit drawer's `CroutonPagesInlineEditor`): its live room is fixed when it mounts, so a reused instance shows and saves the previous page's text (#4906; guarded by `test/editor-remount.test.ts`). Once the live copy has loaded, losing the connection keeps it attached (`useLiveCopy`, `app/composables/useLiveCopy.ts`, #5620): the editor is never replaced and typing merges on reconnect. |
| `app/components/Workspace/SidebarTabs.vue` | `CroutonPagesWorkspaceSidebarTabs` — the workspace left column (`workspace.vue` `#sidebar`): Pages · Blocks `CroutonTabs` (`:bar="false"`) at `lg`+, the tree kept mounted with v-show and always the last element so the pill space still lands on its list (#4571; the wrapper hands the padding on one level); below `lg` just the tree, no panel (#5060); switches to Blocks when a layout block becomes active (#5091) |
| `app/components/Workspace/Sidebar.vue` | `CroutonPagesWorkspaceSidebar` — page tree + search + Filters (#4640, #5242): per-option dot/icon + count, result line `{shown} van {total}`, a kept page under a filtered-out parent shows as a root, moves refused while a filter is changed (message via `useNotify`, tree redrawn via `:key`; reorder toggle disabled), filtered empty state with Filters wissen; rows whose live text differs from the last save get `_unsavedText` (from `usePagesUnsaved`, set on copies before `buildTree` and in search results, never the ghost row); the list asks once on mount and once 1.5 s after the last change of `pages`, the selected page or the reset tick — 1.5 s because the co-editing service writes a room 1 s after the last edit (#5891). Mounted for real in `test/workspace-sidebar-filters.test.ts` |
| `app/components/Workspace/BlocksPanel.vue` | `CroutonPagesWorkspaceBlocksPanel` — search + `CroutonEditorInserterList` fed by `buildInserterGroups` and crouton-editor's `useActiveBlockInserter`; a click inserts at the active editor's cursor (`@mousedown.prevent` keeps its selection); no active editor → `pages.workspace.blocksPanel.noEditor` (#5060). When a layout block is selected (crouton-layout's `useActiveLayoutInserter` active, checked first), it shows that layout's blocks as draggable rows (click → `add`, drag → MIME `application/x-crouton-block` + `setDragging`), filtered by the same search box; it sets `panelPresent` on mount/unmount so the layout hides its inner list (#5091) |
| `app/components/Editor/BlockEditorWithPreview.vue` | `CroutonPagesEditorBlockEditorWithPreview` — block editor + live preview tabs. Renders **inline at every size** (hosted in the full-height Content tab, #307) with an optional fullscreen focus mode (teleports the same instance into a modal). A language whose content doesn't fit the editor (unknown block, #4799) shows a warning and only the Preview tab; nothing is written back, and a clean language gets the editor back. Content stored as HTML or plain text opens converted in the editor (`CroutonEditorBlocks`, crouton-editor); opening never emits or saves; content that converts to nothing gets the same warning (`contentLocked`) (#5615). On sites with live co-editing the live copy is filled from the converted doc (schema from a hidden real editor, `Editor/SchemaProbe.vue` = `CroutonPagesEditorSchemaProbe`, same extension list via `app/composables/usePageBlockExtensions.ts`); content that can't convert opens the whole page without the live copy for that load, read-only with the same warning, and Save keeps the stored text (`app/utils/live-copy-html.ts`, #5660). While a layout block is active (`useActiveLayoutInserter`) it passes `inserterOverride` (that layout's blocks, « Ajout dans la mise en page », choose → `add`, startDrag → crouton-layout's `useLayoutTouchDrag().start` (hold a tile to finger-drag it into the layout, #5188)), so the phone « + » sheet adds layout blocks; it provides `'croutonPagesSheetAddsLayoutBlocks'` (true below `lg`) so `PaneBlockView` hides its inner strip there (#5092). |
| `app/components/Editor/BlockEditor.vue` | Block-based page editor |
| `app/components/Editor/PreviewSlideover.vue` | `CroutonPagesEditorPreviewSlideover` - The editor's « Preview » drawer: header, language buttons, draft badge; hosts `CroutonPagesEditorPreviewFrame` (#4622); fed by Workspace/Editor's `previewPage` (`livePagePreview` in `app/utils/page-preview.ts`), which re-reads the live (unsaved) text when the drawer opens and on every live change while open (#5198). |
| `app/components/Editor/PreviewFrame.vue` | `CroutonPagesEditorPreviewFrame` - Phone 390 / Tablet 820 / Desktop 1280 / Wide 1600 picker; an iframe of `/admin/[team]/pages-preview` at the real width (so window breakpoints follow it), scaled to fit with « N px wide · shown at P% ». Sends the unsaved page over same-origin postMessage after the frame's ready message, and on every change. Logic in `app/utils/preview-frame.ts` (`frameLayout`, `acceptPreviewMessage`, tested). |
| `app/pages/admin/[team]/pages-preview.vue` | The preview frame's route (`public` layout, `pages:edit` guard, noindex): renders the page it receives by postMessage, follows the page's layout + `hideNav`, always hides auth controls; never sets `pageEditing`; loads the team's saved blocks (`useSavedLayoutBlocks`) and provides `PANE_LAYOUT_FOLLOW_KEY` (`app/utils/pane-layout-follow-key.ts`) so each pane block shows the current saved blocks (#6081). |
| `app/pages/admin/[team]/block-preview/[blockId].vue` | One registered layout block by itself at a fixed address (#5686): builds an unsaved one-block page in memory (`buildBlockPreviewPage` in `app/utils/block-preview.ts`, tested in `test/block-preview.test.ts`) and renders it through `CroutonPagesRenderer` in the `public` layout, behind the `pages:edit` guard, noindex. Unknown id → 404. Never reads or writes a stored page or layout. |
| `app/components/Editor/Toolbar.vue` | `CroutonPagesEditorToolbar` - One bar (#5196, #5416): `← back · page name (title prop) · language · Ouvrir · ⋯ (status dot/badge + visibility icon) · Save`; tabs on their own row on a phone. The ⋯ trigger shows the current status and visibility: below @md the pages list's own mark (`CroutonPagesStatusMark`, tooltips off), from @md a `UBadge` word (both in `data-review="editor-status-mark"`) and the visibility icon (`editor-visibility-mark`), with aria-label `More · <status> · <visibility>`; « Ouvrir » (`editor-open`) is its own button (not in create mode; drafts too — editors see the draft bar; disabled for archived pages; `window.open`). Back shows at every width with `showClose` (emits `close`), else only below @lg (emits `back`); no ×. ⋯ is a bottom `UDrawer` below `lg` (`useBreakpoints(breakpointsTailwind).smaller('lg')`; status and visibility update in place with an explaining line each — `pages.statusHint.*`, `pages.visibilityHint.*`, headings `pages.moreSheet.*`; History / Preview open inside it as a second screen with ← back, filled by the host's `#history` / `#preview` slots, state in `v-model:sheet`; Generate / Delete close it) and a `UDropdownMenu` from `lg`, holding status (emits `update:status`), visibility (emits `update:visibility`), Preview, History (with Activité), Generate (AI), Delete (asks first). Tested in `test/editor-toolbar-more.test.ts`. |
| `app/components/Card.vue` | `CroutonPagesCard` - A page row/card for `CroutonCollection` (`cardComponent`), in tree / list / grid layouts. The tree row ends with the hidden-from-menu eye, then `CroutonPagesStatusMark` (status dot + visibility icon), then the `#presence` slot. With `item._unsavedText` the tree row's address line adds « · ✎ Not saved » (`text-warning`, `pages.sidebar.notSaved`); the slug truncates first (#5891, `test/card-unsaved-label.test.ts`). |
| `app/components/StatusMark.vue` | `CroutonPagesStatusMark` - A page's status dot (8 px, `bg-warning`/`bg-success`/`bg-error`) + visibility icon (`size-3.5 text-muted`); props `status`, `visibility` (unknown → draft / public), `tooltips` (default true: each in a `UTooltip` naming it). Used by the pages list row (`Card.vue`) and the editor's ⋯ button below @md (#5416). Tested in `test/editor-toolbar-more.test.ts`. |
| `app/components/Editor/SettingsPanel.vue` | `CroutonPagesEditorSettingsPanel` - Page-settings fields panel, rendered **inline in the editor's "Settings" tab** (#307 — no longer a slideover). Sections: General (page type, parent), Appearance (layout), Navigation (in-menu + chrome toggles), Access (scoped access code). Owns no state — re-emits `update:*` events for the parent to apply. |
| `app/components/Editor/LayoutPicker.vue` | `CroutonPagesEditorLayoutPicker` - Visual layout selector: a grid of selectable cards (wireframe thumbnail + icon + label + description) over `layoutOptions`. Emits `update:modelValue` + `layout-change`. |
| `app/components/Editor/PageTypePicker.vue` | `CroutonPagesEditorPageTypePicker` - Vertically-stacked radio selector for page type (icon + name + description). Options come from `usePageTypes()` (descriptions are package-authored i18n keys in `app.config` pageTypes). |
| `app/components/Form.vue` | Page creation/editing form |
| `app/types/blocks.ts` | Block type definitions |
| `app/utils/block-registry.ts` | Block definitions and schemas |
| `app/components/Blocks/Properties/ImageEditor.vue` | Image property editor for block panel (upload, URL, preview) |
| `app/utils/content-detector.ts` | JSON vs HTML content detection |
| `app/editor/extensions/page-blocks.ts` | TipTap extensions bundle |
| `app/pages/[team]/[...slug].vue` | Public page catch-all route |
| `app/utils/forward-locale.ts` | `resolveForwardLocale()` — the language a no-language address forwards to; reads only values present on server and browser (`useI18n()`, `runtimeConfig.public.i18n`), unit-tested in `test/forward-locale.test.ts` |
| `server/plugins/single-team-rewrite.ts` | Config-driven single-team URL rewriter (Nitro plugin) |
| `server/plugins/domain-resolver.ts` | Resolves custom domains to teams (Nitro plugin) |
| `server/api/teams/[id]/pages.get.ts` | Get published pages for navigation (supports `?pageType=` filter; with it, `content` and every language's `content` in `translations` follow saved blocks, #6054) |
| `server/api/teams/[id]/pages/[...slug].get.ts` | Get one page by its nested slug path for public rendering. Published pages for everyone (per visibility); a draft only for a signed-in user with `pages:edit` in that team (answered `private, no-store`), everyone else gets 404; archived is 404 (#5383). After the access check and translations, `content`, every language's `content` in `translations` and `meta.translations` carry the current saved blocks (#6054) |
| `server/utils/page-saved-blocks.ts` | **Follow saved blocks on a published page (#6054)** — `followSavedBlocksInContents(teamId, contents)` (each content back in its own type, string or object; HTML / invalid JSON / no saved block → unchanged; finds `paneBlock` layouts at any depth, so inside a `mediaTextBlock` too) and `followSavedBlocksInPages(teamId, pages)` (sets `content` and each language's `content` in `translations` on the response objects, a string `translations` stays a string; never writes the stored row). Replaces each saved-block copy (`nested` node with a `ref`) with the team's current row: crouton-layout's `readTeamSavedBlocks` (one query for all, none when no content holds a `ref`) + `followSavedBlocks`, registry from `useAppConfig().croutonLayoutBlocks`. Any error, also a missing `layout_configs` table (pocs without it), is caught → the content as stored. Tests: `test/page-saved-blocks.test.ts` (T4–T7) |
| `app/stubs/AIPageGenerator.vue` | Stub for AI page generator (real impl in crouton-ai) |
| `collections/pages/` | **The `pagesPages` collection, owned end to end (#2278)** — schema, queries, CRUD routes, types, list, composable. See *The `pages` collection ships with this package* |
| `server/db/schema.ts` | Re-exports `pagesPages` and `pagesVersions` so NuxtHub / `db:generate` in each consuming app picks up both tables |
| `nuxt.config.ts` | Layer configuration (extends `collections/pages`) |
| `seed/index.ts` | Seed provider + `createPageWithBlocks` helper (`@fyit/crouton-pages/seed`) — injected onto `SeedContext` for block packages |

## Architecture

```
App Package (e.g., Bookings)
    │
    │  registers pageTypes in app.config.ts
    ▼
usePageTypes() composable
    │
    │  aggregates all page types
    ▼
Admin: PageTypeSelector
    │
    │  admin creates page with selected type
    ▼
Database: pagesPages collection
    │
    │  stores page with pageType field
    ▼
Public: /[team]/[...slug].vue
    │
    │  fetches page by slug
    ▼
CroutonPagesRenderer
    │
    ├── pageType === 'core:regular' → CroutonPagesRegularContent
    ├── pageType === 'bookings:calendar' → CroutonBookingsCalendar
    └── pageType === '{layer}:{col}-detail' → CroutonPagesCollectionPageRenderer
                                                  └── Fetches item → resolves {Name}Detail, else CroutonPagesItemFallback (title, subtitle, image, `blocks` fields)
```

## The `pages` collection ships with this package (#2278)

The package owns the `pagesPages` collection end to end. Nothing about it is generated into an app.

```
packages/crouton-pages/collections/pages/     # a Nuxt layer, extended by nuxt.config.ts
├── types.ts                                  # PagesPage, NewPagesPage
├── app/composables/usePagesPages.ts          # columns, zod schema, pagesPagesConfig
├── app/components/List.vue                   # PagesPagesList
├── server/api/teams/[id]/pages-pages/        # CRUD + move/reorder routes
└── server/database/{schema,queries}.ts       # pages_pages + pages_versions tables + query functions
```

- `nuxt.config.ts` extends `collections/pages`; `app/app.config.ts` registers `pagesPages` under
  `croutonCollections`; `server/db/schema.ts` re-exports the tables (`pagesPages`, `pagesVersions`) so each app's
  `db:generate` picks them up. Table name, API path and registry key are byte-identical to what apps used to
  generate, so a deployed database needs no migration.
- **Moved from kassa's generated layer** (it carried the real hand edits: null-tolerant types
  #1403, partial-locale PATCH #1414, pagination, server timing). The one change on the way in:
  the default-locale check (`translations.<locale>.title` + `.slug` required) now reads the
  app's locale at runtime (`useRuntimeConfig(event).croutonI18n.defaultLocale`) in the POST and
  PATCH handlers instead of a hardcoded `nl`. The client zod schema no longer names a locale.
- **Apps must not generate it**: the manifest sets `ownsCollections: true`, so `crouton config`
  refuses `pages/pages`. An app gets pages by extending `@fyit/crouton-pages`, nothing else.
- **App server code** (seed scripts) imports the table from
  `@fyit/crouton-pages/collections/pages/server/database/schema` (also `…/queries`, `…/types`).
- Changing a column = edit `collections/pages/server/database/schema.ts` here, then `db:generate`
  in each app. `schemas/pages.json` is the manifest's AI-hint description, not a generator input:
  change both together.
- The admin editor is `Workspace/Editor.vue`; the generated `PagesPagesList` is the plain list.

### Kept copies (pages_versions, #5053)

- Table `pages_versions` (`pagesVersions`, next to `pagesPages` in `collections/pages/server/database/schema.ts`):
  `id`, `teamId`, `pageId`, `locale`, `content` (the language's content exactly as saved), `createdAt`
  (`timestamp_ms`, so quick saves don't tie), `createdBy`; index on (`teamId`, `pageId`, `locale`, `createdAt`).
- Written after a save by the shared core `server/utils/page-content-save.ts` (`keepPageVersions`, plus
  `pageActivityMetadata` for History), called by the PATCH (`[pageId].patch.ts`) and by Claude's
  `savePageContentForMcp` (`page-live-source.ts`, #5108): one row per language whose **content**
  really changed (`contentChanged`) and is not empty. Title/SEO-only changes, a removed language and a
  new title-only language write nothing. Create keeps no copy (the first save is the first copy).
- Keeps the newest **20 per page per language**: the same request reads that team+page+language's ids
  newest first (`createdAt`, then `id`) and deletes the rest with `inArray` — no `.limit()`/`.offset()`.
- The new ids go into the Activité entry as `metadata.versions: { <locale>: <versionId> }`.
- The entry also gets `metadata.fields`: `{ field, locale?, from?, to? }[]`, the fields that save changed in the stored page, built from the row before and the saved row with the unsaved card's rules (`pickPageSettings` / `listPageUnsavedChanges` / `unsavedContentLocales`; a flat row is filed under the default language first, `rowTranslations`). Left out when nothing changed or no row from before; a failure only drops `fields` (#5798).
- Read one back with `GET /api/teams/[id]/pages-pages/[pageId]/versions/[versionId]` → `{ id, locale, content, createdAt }`;
  `requireCan('pages:edit')`, team- and page-scoped, 404 when pruned or not this page's (#5070).
- Guarded: a failed copy is logged and **never blocks the save** (the entry then has no `versions`).
- Page delete removes the page's copies after `deletePagesPage` succeeds (a 404 touches none).

### Using Pages in a New App

1. Extend the package in `nuxt.config.ts`: `extends: ['@fyit/crouton-core', '@fyit/crouton-pages']`
2. `pnpm db:generate` → the `pages_pages` and `pages_versions` tables land in the app's migrations
3. Navigate to `/admin/[team]/workspace`

## Page Type Registration

Apps register page types in `app.config.ts`. **`name`, `description` and `icon`
are all REQUIRED** on `CroutonPageType` (enforced by the type — a registration
missing `description` or `icon` is a TypeScript error). `name`/`description` are
i18n keys (like `CroutonAppConfig.name`), translated at render via `useT()`'s
`t()`; `icon` is a Lucide class (`i-lucide-*`). The page-type picker shows the
`icon` + `name` as the label and the `description` as a one-line explanation
beneath it, so each contributing package owns its own copy in its locale files
(e.g. `bookings.pageTypes.calendar.name` / `.description`). **When you add a new
page type to a package, always supply all three** — they're what make the type
legible in the picker.

```typescript
export default defineAppConfig({
  croutonApps: {
    bookings: {
      id: 'bookings',
      name: 'bookings.title',
      pageTypes: [
        {
          id: 'calendar',
          name: 'bookings.pageTypes.calendar.name',
          description: 'bookings.pageTypes.calendar.description',
          component: 'CroutonBookingsCalendar',
          icon: 'i-lucide-calendar',
          category: 'customer'
        },
        {
          id: 'my-bookings',
          name: 'bookings.pageTypes.myBookings.name',
          description: 'bookings.pageTypes.myBookings.description',
          component: 'CroutonBookingsList',
          icon: 'i-lucide-list',
          requiresAuth: true
        }
      ]
    }
  }
})
```

The core types shipped by this package use the `pages.pageTypes.*` keys (see
`i18n/locales/{en,nl}.json`). `t()` returns the key unchanged when no translation
exists, so the dynamic page types derived from publishable collections (which use
plain-string names) remain safe when piped through `t()`.

## Publishable Collections

Collections with `publishable: true` in their config auto-register as page types at runtime. No manual `croutonApps` registration needed.

**How it works:**
1. `usePageTypes()` scans `croutonCollections` for entries with `publishable: true`
2. For each, it creates a synthetic page type using `CroutonPagesCollectionPageRenderer`
3. The renderer fetches the collection item and resolves `{Name}Detail`, else the visitor fallback `CroutonPagesItemFallback` (never the admin `CroutonDetail`, #5452)
4. The page form shows a `CroutonFormReferenceSelect` item picker and auto-populates the title

**Example:** A collection `shopBikes` with `publishable: true` creates page type `shop:shopBikes-detail`.

### Describing the derived page type (name / description / icon)

A publishable collection can describe how its derived page type appears in the
page-type picker — the same `name`/`description`/`icon` a package-registered
page type carries — via an optional `pageType` block on the collection config
(typed on `CollectionConfig` in crouton-core). Every field is optional and
falls back gracefully:

```typescript
croutonCollections: {
  shopBikes: {
    publishable: true,
    adminNav: { icon: 'i-lucide-bike' },     // reused as the page-type icon
    pageType: {
      description: 'shop.bikes.pageType.description', // i18n key (or plain text)
      icon: 'i-lucide-bike',                  // overrides adminNav.icon if set
      // name / category optional
    }
  }
}
```

Resolution in `usePageTypes()`:
- **name** → `pageType.name` ?? generated `"{Capitalized Name} Page"`
- **description** → `pageType.description` ?? the generic key
  `pages.pageTypes.collectionDerived.description` (kept as a **raw key** so the
  consumer's `t()` resolves it, like package descriptions)
- **icon** → `pageType.icon` ?? `adminNav.icon` ?? `i-lucide-file-text`

So a publishable collection's page type is never description-less, and picks up
its admin icon automatically. Names/descriptions are passed through `t(value,
value)` at render (Workspace/Editor `pageTypeOptions`), so plain-string names
don't get this app's missing-key `[…]` bracketing.

## usePageTypes() Composable

```typescript
const {
  pageTypes,           // All aggregated page types (apps + publishable collections)
  pageTypesByApp,      // Grouped by source app
  pageTypesByCategory, // Grouped by category
  getPageType,         // Get by fullId (e.g., 'bookings:calendar')
  hasPageType,         // Check if exists
  getDefaultPageType   // Returns 'pages:regular'
} = usePageTypes()
```

## Block-Based Page Editor

The package includes a block-based page editor using TipTap and Nuxt UI page components.

### Block Types

| Block | Component | Purpose |
|-------|-----------|---------|
| `heroBlock` | UPageHero | Title, description, CTA, image |
| `sectionBlock` | UPageSection | Feature grid with icons |
| `ctaBlock` | UPageCTA | Call-to-action banner |
| `cardGridBlock` | UPageGrid + UPageCard | Grid of cards |
| `separatorBlock` | USeparator | Visual divider |
| `imageBlock` | figure + img | Standalone image. `frame` switch (default on; rounded border + shadow) — off for logos and cut-outs. The extension parses `data-frame` with `booleanAttr` (`block-utils.ts`); the renderer asks `hasImageFrame` (`utils/block-display.ts`). |
| `logoBlock` | UPageLogos | Logo row. Wraps onto more lines on narrow screens (`flex-wrap`, logos may shrink). Items are mapped by `toLogoItems` (`utils/block-display.ts`). |
| `mediaTextBlock` | MediaTextBlock (render) / MediaTextBlockView (editor) | **Image + text** (#4599) — a node that HOLDS child blocks (`content: 'block+'`): a photo (`src`, `alt`, `frame`) on one `side` (left/right, optionally `sticky`) next to editable rich content. Columns by container query: two from a 40rem-wide block, stacked (photo first) below. Not an extension of `twoColumnBlock`, whose columns are plain text fields. |
| `richTextBlock` | prose div | Standard text content. Editor node `editor/extensions/rich-text-block.ts` (#4436) keeps it intact through an editor save (read-only view; not offered in the insert menu). |
| `qrCodeBlock` | CroutonQrCode | Scannable QR code linking to a CMS page (via the `page` field picker) or a custom URL. Resolves `pageId` → absolute public URL with `usePageLink().resolve()` + `useRequestURL().origin`. |
| `paneBlock` | CroutonLayoutResponsiveRenderer (render) / CroutonLayout + PaneLayoutFullscreen (editor) | **Bridge block (#716, completed #706)** — hosts a *pane layout* inside the document flow. `attrs.layout` is a `LayoutTree` (the "layout is data" shape) + `attrs.height` — px (160–2000, default 480) , `'screen'` (`max(320px, 90svh)`) or `'content'` (« Grow with content »: no fixed height, no `overflow-hidden`, the layout renders **not** bounded in normal page flow (#983) so the page itself scrolls; the inline composer keeps 480 px to edit in), one rule in `app/utils/pane-block-height.ts` (`paneBlockHeightStyle`, `paneBlockGrows`) used by both the published box and the editor; the editor header's **Height** select (Standard 480 / Screen height / Grow with content; any other saved px shows read-only) sets it (#5286, tested by `test/pane-block-height.test.ts` and `test/pane-block-height-control.test.ts`). Public render uses crouton-layout's `CroutonLayoutResponsiveRenderer` (view mode and `bounded` except on `'content'` — #5222: the box keeps `attrs.height`; each pane's block scrolls inside it, tested by `test/pane-block-render-bounded.test.ts`; no `width` → server-drawn container queries, #4772) inside a `CroutonLayoutStoreScope` keyed on the tree's sources with block defaults filled in (`withDefaultSources`, #5206), so a Calendar placed without a source still gets the bookings store; the header's **Edit layout** button opens `PaneLayoutFullscreen` (`CroutonLayoutBreakpointAuthor` in a fullscreen `UModal`): Done writes the whole tree to `attrs.layout`, ✕/Esc discards (#4762). The **in-editor composer** (`Blocks/Views/PaneBlockView.vue`) hosts the editable `CroutonLayout` so authors arrange panes inline; the height goes in as `canvas-height` (the wrapper keeps `data-pane-height`, no inline height), and the box shows the version for the author's screen with « Tailles » for the other widths (#5628, `test/pane-block-canvas-height.test.ts`). The TipTap node (`editor/extensions/pane-block.ts`) round-trips `attrs.layout` through an editor save (serializes to `data-layout` JSON; JSON content storage preserves the object). The pane tree serializes into the page's existing `content` JSON — no new page type or table. `attrs.layout` is untrusted → `sanitizeLayoutTree` on render, then `foldsToButtons` (crouton-layout, #5832): a saved fold is a button at the same widths — on render, in `seedPaneLayout` and in the box's getter; nothing is written until a real edit; the renderer allowlists each leaf `blockId`. |

### Content Format

Content is stored as JSON in the `content` TEXT column:

```typescript
interface PageBlockContent {
  type: 'doc'
  content: PageBlock[]
}

interface PageBlock {
  type: 'heroBlock' | 'sectionBlock' | 'ctaBlock' | 'cardGridBlock' | 'separatorBlock'
  attrs: Record<string, any>
}
```

### Auto-Detection

The `Renderer.vue` component auto-detects content format:
- **JSON with `type: 'doc'`** → Renders as blocks via `BlockContent.vue`
- **HTML string** → Renders as legacy content via `RegularContent.vue`
- **Empty** → Shows empty state

### Using the Block Editor

```vue
<CroutonPagesEditorBlockEditor
  v-model="content"
  placeholder="Type / to insert a block..."
/>
```

### usePageBlocks() Composable

```typescript
const {
  parse,              // Parse JSON to blocks
  serialize,          // Serialize blocks to JSON
  detectFormat,       // Detect content format
  createEmpty,        // Create empty doc
  fromHtml,           // Convert HTML to blocks
  addBlock,           // Add block to content
  removeBlock,        // Remove block by index
  updateBlock,        // Update block attrs
  moveBlock,          // Reorder blocks
  getAvailableBlocks, // Get block menu items
  getBlockCategories, // Get blocks by category
  getDefinition,      // Get block definition
  getDefaults         // Get default attrs
} = usePageBlocks()
```

### Image Properties in Blocks

Block properties with `type: 'image'` are rendered with `ImageEditor.vue`, which provides:
- Image preview with edit/delete overlay buttons
- Upload: with crouton-assets installed, opens `CroutonAssetsPicker` on its upload step (crop → alt text → saved to the media library; no second crop afterwards); without it, `CroutonImageUpload` auto-uploads to `/api/upload-image`
- Direct URL input mode
- Emits image URL string via `v-model`

### Per-block visibility (`blockVisibility`)

Every block — core **and** addon — carries an optional `blockVisibility` attr
holding per-block display conditions. It rides the same rails as `blockSize`:
defined in `app/editor/extensions/block-utils.ts`, registered once as a TipTap
**global attribute** (`page-blocks.ts` `addGlobalAttributes()` +
`addon-block-factory.ts`), so no block type registers it individually.

```ts
interface BlockVisibility {
  audience?: 'anonymous' | 'authenticated'        // omitted = anyone
  roles?: ('owner' | 'admin' | 'member')[]        // naming any role implies authenticated
  viewports?: ('mobile' | 'tablet' | 'desktop')[] // omitted/empty = all
}
```

Sparse by design — the editor deletes keys that stop restricting anything and
stores `null` rather than `{}`, so a block nobody configured carries nothing and
needs no migration. Serializes into the page's existing `content` JSON (and to
`data-block-visibility` on the HTML round-trip). Logic lives in
`app/utils/block-visibility.ts`, unit-tested in `test/block-visibility.test.ts`.

**⚠️ Presentation filter, NOT a security boundary.** A hidden block is still in
the page payload; it just isn't displayed. Gate sensitive content with the
page-level `visibility` field, which is enforced server-side. The property panel
says so in as many words — the failure mode is an author assuming otherwise.

**Why the two axes resolve differently.** The public page route's SSR HTML must be
the same for every visitor. It is not server-cached today: an inline
one-hour `defineRouteRules` swr rule was never applied under Nuxt 4.6 (NUXT_B4016) and
was removed in #4198. But any shared cache (a CDN, a future route rule) would serve
one render to everyone. Therefore:

- **viewport → CSS classes** on the existing per-block wrapper in
  `BlockContent.vue`. One hide-class per *excluded* band (`max-md:hidden`,
  `md:max-lg:hidden`, `lg:hidden` — boundaries 768/1024, matching `Nav.vue` and
  `layouts/public.vue`). Resolves per-device in the browser: cache-safe, no JS,
  no flicker. These class strings must stay **whole literals** or Tailwind's
  scanner purges them.
- **audience/roles → after hydration only.** `audienceResolved` is false during
  SSR *and* the first client render (so hydration matches), then true on mount.
  Reading auth state during SSR would bake one visitor's session into the shared
  cached HTML.

A block with **no** audience gate takes neither path — no wrapper class, no
deferral, byte-identical to before the feature existed. `hasAudienceGate()` is
what decides that, and viewport-only blocks deliberately return false.

Auth is read defensively: crouton-auth is not a dependency of this package, so
`useSession()`/`useTeam()` are resolved in try/catch and an unknowable reader
means **show** the block — a missing auth package can never blank a page. Same
for corrupt stored values: every unusable input fails *open*.

The block property panel's preview (`BlockPropertyPanel`) passes
`ignore-visibility` so an author always sees the block being configured, even
one they just hid from themselves. The page previews (the Content tab's Preview
and the « Preview » drawer, both `CroutonPagesEditorPreviewFrame`) render through
`CroutonPagesRenderer` without it: viewport rules follow the picked width, and
blocks for signed-out visitors are hidden from the signed-in editor (#4688).

### Adding Custom Blocks

1. Define type in `app/types/blocks.ts`
2. Add definition in `app/utils/block-registry.ts`
3. Create TipTap extension in `app/editor/extensions/`
4. Create view component in `app/components/Blocks/Views/`
5. Create render component in `app/components/Blocks/Render/`

### Block i18n (`useBlockI18n`)

Block-definition strings (`name`, `description`, field `label`/`description`,
and select-option labels) are translated for the insert menu (the « / » popup and
the « + » insert sheet, whose labels come from `pages.editor.insertBlock` /
`searchBlocks` / `noBlocksFound` via `inserterLabels`) (`BlockEditor`,
`BlockEditorWithPreview`, `BlockToolbar`) and the property panel
(`BlockPropertyPanel`) via the `useBlockI18n()` composable. It supports two
conventions at once:

- **Addon blocks** (e.g. `@fyit/crouton-sales`) put **explicit i18n keys**
  directly on the definition (`label: 'sales.blocks.…'`).
- **Core blocks** (`block-registry.ts`) keep **plain English** on the
  definition; their translations live under a derived key namespace,
  `pages.blockLibrary.<shortType>.{name,description,fields.<field>.{label,description,options.<value>}}`
  (`shortType` = block type minus the `Block` suffix, e.g. `heroBlock` → `hero`),
  in `i18n/locales/{en,nl,fr}.json`. The English literal in the registry is the
  fallback, so the registry itself is never edited for i18n.

`useBlockI18n` resolves each string by trying the literal value as a key first
(addon keys), then the derived core key, then the original text. **Important:**
this app's `t()` renders a missing key as `[key]`, so values are always passed
with a fallback (`t(value, fallback)`) — never wrap a block string in bare
`t(value)`, or plain English core strings will render bracketed. To translate a
core block, add/extend the `pages.blockLibrary.<shortType>` entry in all three
locale files (keep en/nl/fr at parity).

## Component Naming

Components auto-import with `CroutonPages` prefix:
- `PublicPage.vue` → `<CroutonPagesPublicPage :locale="..." />`
- `Renderer.vue` → `<CroutonPagesRenderer />`
- `CollectionPageRenderer.vue` → `<CroutonPagesCollectionPageRenderer />`
- `RegularContent.vue` → `<CroutonPagesRegularContent />`
- `BlockContent.vue` → `<CroutonPagesBlockContent />`
- `Footer.vue` → `<CroutonPagesFooter />`
- `FooterRenderer.vue` → `<CroutonPagesFooterRenderer />`
- `Editor/BlockEditor.vue` → `<CroutonPagesEditorBlockEditor />`
- `Editor/Toolbar.vue` → `<CroutonPagesEditorToolbar />`
- `StatusMark.vue` → `<CroutonPagesStatusMark :status :visibility :tooltips />`
- `Editor/UnsavedCard.vue` → `<CroutonPagesEditorUnsavedCard />`
- `Editor/SettingsPanel.vue` → `<CroutonPagesEditorSettingsPanel />`
- `Editor/LayoutPicker.vue` → `<CroutonPagesEditorLayoutPicker />`
- `Editor/PageTypePicker.vue` → `<CroutonPagesEditorPageTypePicker />`
- `Blocks/Render/HeroBlock.vue` → `<CroutonPagesBlocksRenderHeroBlock />`
- `Blocks/Render/PaneBlock.vue` → `<CroutonPagesBlocksRenderPaneBlock />` (the #716 bridge block — delegates to `CroutonLayoutResponsiveRenderer`; applies an injected `PANE_LAYOUT_FOLLOW_KEY` function before `sanitizeLayoutTree` (default: unchanged; never loads rows itself, #6081; `test/pane-block-render-follow.test.ts`))
- `Blocks/Views/PaneBlockView.vue` → `<CroutonPagesBlocksViewsPaneBlockView />` (the #706 in-editor pane composer — hosts the editable `CroutonLayout`; paired with `editor/extensions/pane-block.ts`; passes `:inserter-active="selected"` and `:palette="!(panelPresent || sheetCanAddLayoutBlocks)"` — the second is injected from `'croutonPagesSheetAddsLayoutBlocks'` (default false), provided by `BlockEditorWithPreview` below `lg` (#5091, #5092); passes `:canvas-height` (#5628))
- `Blocks/Views/PaneLayoutFullscreen.vue` → `<CroutonPagesBlocksViewsPaneLayoutFullscreen />` (the full-screen Edit layout editor, #4762; seeded/compared via `app/utils/pane-layout-edit.ts` — `seedPaneLayout`, `isSameLayout`, `followPaneLayout` (the seed and the inline box get the layout with saved blocks brought up to date; same object when nothing changes; never written back, #6081; `test/pane-layout-follow.test.ts`, `test/pane-block-view-follow.test.ts`); the seed reads folds as buttons, #5832)

## URL Structure

- **Public pages**: `/[team]/[locale]/[...slug]` — **nested by hierarchy**. A child
  page lives at its full ancestor chain, e.g. `/acme/en/events/summer-fair`, not
  `/acme/en/summer-fair`. Slugs are unique per team (`UNIQUE (teamId, slug)`), so
  the **last** segment identifies the page, unless the address is a binder item (see
  below); the preceding segments must match its ancestor slugs or the lookup 404s
  (canonical enforcement).
- **Collection binder items**: `/[team]/[locale]/{binder-slug}/{item}` — a page wins
  only when its parent chain matches the whole address; otherwise, when the segment
  before is a collection-binder page whose own parents match, the last segment is the
  item: for a collection with an opted-in translatable `slug` (registry `getBySlug`)
  its slug in the page's language, then in the default language, then its id; else its
  id. The route answers with the resolved id in `config.binderItemId` and `meta.itemId`,
  `meta.itemPaths` (the item's segment per configured language,
  `croutonI18n.supportedLocales`) plus `meta.slugAddresses: true` for opted-in
  collections (#4424; `server/utils/binder-item.ts` `itemPathSegments`,
  `hasSlugAddresses`). An opted-in binder page (list or item) also gets
  `config.slugAddresses: true`, and `pages.get.ts` sets `slugAddresses: true` on its nav
  row. Every binder page (list or item) also gets `config.binderPath`: the binder's full
  address in the request's language, parents included (e.g. `library/articles`), which
  the renderer uses as the base of its item and back links (#4425). On read only. `PublicPage.vue` redirects (302, not 301: slugs are editable) an item address
  whose last segment differs from `meta.itemPaths[locale]` (the id address, or another
  language's slug) to that address, and builds the item page's canonical and hreflang
  links from `meta.itemPaths` (`binderItemRedirectPath`, `withItemSegment` in
  `app/utils/page-path.ts`); on a public binder the route also sends `meta.mainPaths` (the main
  binder's full path per language: published, public, not noindex, filter shows the item, lowest
  `order`, ties lowest id — `pickCollectionBinder`; none → the opened page) and canonical, og:url
  and hreflang use it instead of the opened address (#5594). The redirect still uses
  `meta.fullPath`. The admin preview never redirects (#5377). The tab title is the item's
  `title` role and the meta/og/twitter description its `description` role (else
  `subtitle`), both in the page's language (`app/utils/item-seo.ts`); no
  description tag when both are empty (#4421). The item must exist and be readable by
  this visitor the way the renderer fetches it (public binder: the public item endpoint's
  rules; any other visibility: a team-member session, own rows only for `list: 'own'`)
  and shown by this binder's filter (`binderShowsItem`, #4426),
  otherwise the page answers 404 — after the page's own 401/403 checks (#5296,
  `server/utils/binder-item.ts` `findBinderItem`). The same refusals apply to a slug
  address (`findBinderItemByAddress`, `getBySlug` called without an owner);
  `findBinderItem`, used by the public JSON item endpoint, stays id-only. On a non-public binder over a
  collection the server query list doesn't hold, the item is not checked (the page
  answers as before).
- **Admin**: `/admin/[team]/workspace` (the Finder-style pages workspace)
- **Homepage**: `/[team]/[locale]/` (first published root page, lowest `order`, ties broken by page id (same rule as the Workspace list, `comparePageOrder`); Claude's `set_home_page` / `setHomePageForMcp` in `server/utils/page-live-source.ts` moves a page to order 0; `move_page` (`movePageForMcp`) at the top level with order 0 does the same; `update_page_settings` writes settings via `updatePageSettingsForMcp`)

**Building URLs:** always go through `app/utils/page-path.ts` (`buildSlugPath` walks
the parentId chain → localized slug path; `buildPagePath` adds team/locale prefix; `buildSeoUrl` builds the canonical/og:url/hreflang
URLs from the team **slug** (`publicTeamSegment`: route param → slug → id), never the bare team id;
binder list links use `buildBinderBasePath` with `binderListSlug(page)` (the binder's full address, parents included, from the server's `config.binderPath`; falls back to `page.slug`); the menu uses `buildPagePath` + `buildSlugPath`; the page editor's collection block uses, per item, `usePageLink().resolve(binder.id)` for the first binder by menu order whose filter shows that item (`pickCollectionBinder(pages, collection, item)`, `app/utils/collection-block.ts`; no such binder → no link; without an item it only answers whether the collection has any published binder, #4426); all then `buildBinderItemPath(basePath, item, { locale, slugAddresses })` — the item's slug in that language for an opted-in collection (`slugAddresses`, set by the server on the binder page's `config` and on nav rows), else its id. The segment rule is `binderItemSegment` in `app/utils/page-path.ts`, which the server's `itemPathSegments` also calls, so links and `meta.itemPaths` always agree).
The lookup endpoint returns `meta.fullPath` (the opened page's nested path) and, for an item on a
public binder, `meta.mainPaths` (the canonical path per language) for SEO. Used by
`useNavigation`, `usePageLink`, the public render route, and the admin "open in
public" button — keep them all on these helpers so the format never drifts.

### Button Row block — link to a CMS page

`buttonRowBlock` buttons support a **Page** mode alongside Custom URL / Download:
the editor stores the selected page's id in `ButtonRowItem.pageId`, and the renderer
resolves it to the canonical (nested, localized) URL via `usePageLink().resolve()`,
falling back to `to` when the page can't be resolved. Picking a page is hierarchy-
and locale-correct automatically.

There is also a **Block** mode (#5532): `ButtonRowItem.blockId` names an `openable`
layout block (picker over `useAppConfig().croutonLayoutBlocks` filtered to
`openable: true`; picking one fills an empty icon with the block's icon). The renderer
draws it as a real `<button>` and, on tap, opens it in `LazyCroutonLayoutBlockPanel`
(crouton-layout) — mounted only after the first tap, keyed by the tapped button, so a
page loads no layout code or block data before. The editor canvas shows a neutral chip
with the block's icon (no tap action). Switching mode (`setMode`) clears the other
modes' fields, `pageId` included. Tests: `test/button-row-block-open.test.ts`,
`test/button-row-editor-block-mode.test.ts`.

### `page` schema field type (reusable page picker)

Block schemas can use `type: 'page'` for any attribute that stores a CMS page id.
`BlockPropertyPanel` renders it as a `USelectMenu` populated from
`usePageLink().pageOptions` (searchable, `{ label, value: pageId }`). The renderer
resolves the stored id via `usePageLink().resolve(pageId)`. Used by `qrCodeBlock`
(its `pageId` attr); reusable by any future block that links to a page.

### Custom property editors can read sibling attrs (`croutonBlockAttrs` provide)

Addon `propertyComponents` editors get only `model-value` + `update:model-value`
from `BlockPropertyPanel`. When an editor needs a SIBLING field of the same
block, the panel **provides** the live editing attrs under the `croutonBlockAttrs`
inject key (the `localAttrs` ref — stable identity, deeply reactive). A custom
editor opts in:

```ts
import type { Ref } from 'vue'
const blockAttrs = inject<Ref<Record<string, unknown>>>('croutonBlockAttrs')
const eventSlug = computed(() => String(blockAttrs?.value?.eventSlug ?? ''))
```

It's purely opt-in (inject) — editors that don't need it are unaffected, and
`inject` returns `undefined` when the component is mounted outside the panel
(degrade gracefully). Used by crouton-sales' `SalesBlocksPropertiesLocationsPicker`
to scope its options to the kitchen-display block's picked `eventSlug` (#119).

## Page Record Schema

```typescript
interface PageRecord {
  id: string
  teamId: string
  title: string
  slug: string
  pageType: string        // 'core:regular' or 'appId:pageTypeId'
  content?: string        // For regular pages (HTML from editor)
  config?: object         // Type-specific settings + page-level flags (see below)
  status: 'draft' | 'published' | 'archived'
  visibility: 'public' | 'members' | 'admin' | 'scoped' | 'hidden'
  showInNavigation: boolean
  parentId?: string       // For hierarchy
  order: number           // For sorting
  path?: string           // Materialized path
  depth?: number          // Nesting level
}
```

### Photo header (`config.headerMedia`, #4599)

Page setting **"Photo header"** (Settings, next to "Hide page navigation"): when the first block is an image, it renders full viewport width at the very top, behind the floating nav (max 60vh, cropped, no frame). It has no effect unless the first block is an image. `headerMedia` is a page-level config key (kept on save by `PAGE_LEVEL_CONFIG_KEYS`). No page state is involved: `layouts/public.vue` marks its top padding with `crouton-pt-nav` / `crouton-pt-bare`, which publish the same padding as `--crouton-top-offset`; the header block (`.crouton-header-media` in `BlockContent.vue`) pulls itself up by that variable — correct in the server HTML, no jump on hydration. Keep the CSS variable in step with the `pt-*` classes in `topPadding`. The default layout clips horizontal overflow (`overflow-x-clip`) so the 100vw breakout adds no sideways scroll.

### Per-page chrome flags (`config.hideNav` / `config.hideAuthControls`)

Pages can hide pieces of the floating nav on their public render — e.g. a
volunteer-facing kassa page hides the member-login pill so PIN-holding
volunteers can't wander into the team login. Two switches in the editor
toolbar's settings popover write sparse booleans into `config`:

- `hideNav` — hides the page-navigation pill (center/hamburger).
- `hideAuthControls` — hides the member login/avatar/admin menu inside `CroutonUserPill` (a scoped visitor's own pill still shows). The
  **language switcher and color-mode toggle always stay** in the right pill.

Plumbing: the public route (`[team]/[locale]/[...slug].vue`) publishes the
flags via `useState('pageChrome')` (same pattern as `pageLayout`), `Nav.vue`
consumes it, and the scoped-page 401 payload echoes them as `data.chrome` so
the access gate renders chrome-less too. On regular pages `handleSubmit`
strips config to the page-level keys (`hideNav`, `hideAuthControls`,
`headerMedia`, `requiredScope` — see "Photo header") instead of nulling it — type-specific config still resets
when the page type changes.

### The floating nav pill (`Nav.vue`) — theme quick-select + action slot

The right pill (bottom-left on full-screen pages) hosts `<CroutonUserPill placement="inline">` (account/status/sign-in, scoped-visitor sign-out, and a "Manage site" admin submenu passed via `extra-items`, only for people who may `pages:edit` (`useCan('pages:edit', { server: false })`, #4105) — the pill itself honours `hideAuthControls`) plus:

**Phone menu** (below md): the menu button's `UPopover` holds `<UNavigationMenu orientation="vertical">` built from `menuItems` (`mobileMenuItems`): a main page with children is a `type: 'trigger'` entry (no link, `defaultOpen` when active) whose first child is the main page itself (`exact: true`), then its children; every link closes the menu; the popover is capped to the available height/width and scrolls (#5738). Tested in `tests/nuxt-ui/phone-menu.test.ts` (real Nuxt UI, its own config).

- **Theme quick-select** — a palette `UDropdownMenu` reading the shared
  `crouton:themePreferenceItems` state (filled by the crouton-themes base layer's
  `themeProvider.client` plugin). Rendered only when that state is populated **and**
  `allowUserThemes` or the reader may `site:manage`, inside `<ClientOnly>` (no hard dep on crouton-themes;
  hidden entirely when the themes layer isn't extended). Dark-mode toggle stays adjacent.
- **Package action slot** — `useCroutonNavPill().visibleActions` render as ghost icon
  buttons. Any layer contributes via `register()` (see the composable in Key Files). The
  **edit-page pencil** is pages' own contribution: `PublicPage.vue` registers it on mount
  (`show: canEdit && !isEditing && page.id`, where `canEdit = useCan(isItemPage ? 'collections:manage' : 'pages:edit', { server: false })`;
  `onSelect: editFromNav`) — it **replaced the old fixed bottom-right FAB**. On a binder item
  page (`config.binderItemId`) the pencil opens the record form
  `useCrouton().open('update', collection, [binderItemId])`, labelled with the collection's form
  title; everywhere else `startEditing()` (the draft bar's Edit always opens the page editor).
  After a save `CollectionBinderRenderer` reloads the item by id (`useMutationListener`, item kept
  on screen), replace-navigates if its address segment changed, and shows "Item Unavailable" if it
  no longer belongs or the reload 404s. Known limit: permission and form use the active team (#4409). Client-only registration, so the button appears just after
  hydration.

While an edit panel is open (`usePublicEditPanelOpen()`: a crouton form panel, `useCrouton().showCrouton`, or the page drawer, `useState('pageEditing')`), the pill gets `:floating-status="false"` and `layouts/public.vue` mounts `<LazyCroutonStatusBar />` in `#teleports`, so a save message draws on top of the panel (#5685). With no panel open, messages show in the pill as before.

## Common Tasks

### Add a new page type in your app

1. Add to `pageTypes` array in your app's `app.config.ts`
2. Ensure the component is globally registered
3. The component receives `page` prop with the page record

### Create admin page list

```vue
<CroutonCollection
  collection="pagesPages"
  layout="tree"
  :columns="['title', 'slug', 'pageType', 'status']"
/>
```

### Render a page programmatically

```vue
<CroutonPagesRenderer :page="pageData" />
```

## Scoped Visibility (token-gated pages)

`visibility: 'scoped'` gates a page behind crouton-auth's **scoped access
tokens** — the accountless tokens volunteers/guests get by redeeming a PIN
(see crouton-auth's grants). Team members always pass too (admin preview).

- **Enforcement** lives in the slug endpoint: a valid token whose
  `organizationId` matches the team unlocks the page; otherwise it falls back
  to a team-member session; otherwise 401. The response is sent with
  `Cache-Control: private, no-store` (same pattern as members/admin) so gated
  content never enters the ISR/SWR cache.
- **Derived scope (read-time, never stored)**: on every scoped-page request
  the endpoint parses the content blocks (base `content`, falling back to any
  locale's translations content) and fires the `crouton:pages:derive-scope`
  Nitro hook with `{ teamId, blocks, result }`. Domain plugins may answer via
  the mutable `result` field — the first non-null answer wins (e.g.
  crouton-sales answers `('event', eventId, nameRequired: true)` for an
  embedded `eventWorkspaceBlock`, so the gate redeems the event's helper PIN
  and the kassa adopts that session). Precedence: **derived >
  `config.requiredScope` > `('page', pageId)` fallback**. No answer (block
  removed, resource deleted) ⇒ self-healing fallback to the stored scope /
  page-code gate — no state to drift, no migration. The hook contract lives
  in `server/crouton-hooks.d.ts`.
- **Narrowing**: the page's `config` json may carry
  `{ "requiredScope": { "resourceType": "event", "resourceId": "..." } }` —
  then only tokens scoped to that resource pass (string comparison; pages
  never learns what the resource is). Either key may be omitted. A derived
  scope outranks it (see above).
- **The 401 payload** echoes the effective scope verbatim (including
  `nameRequired`) in `data.scope`, so `ScopedAccessGate.vue` knows what to
  redeem against. The gate redeems via `useScopedAccess(scope.resourceType)`
  — the composable persists a client-readable per-resourceType session
  (`scoped-access-session-${resourceType}`) that embedded surfaces (e.g. the
  kassa) can adopt; the httpOnly `scoped-access-token` cookie keeps its one
  job, the page's SSR check. `scope.nameRequired` makes the gate's name field
  mandatory (whitespace-only rejected — a UX nudge, not a guarantee; the
  endpoint accepts any non-empty name).
- **Editor hint**: when a scoped page's content contains a block whose
  definition carries `providesScope: true` (a `CroutonBlockDefinition` flag —
  the editor only mirrors the server's derivation), the access-code field in
  the toolbar settings popover hides behind a "gated by a block on this page"
  hint — one trust level per page. A pre-existing `('page', pageId)` grant is
  NOT revoked: while the block is present the derived scope wins and the page
  code is inert; remove the block and the page-code gate resumes.
- **Navigation**: the pages list endpoint includes `scoped` pages for team
  members and for anonymous visitors presenting a valid scoped token, so nav
  shows them exactly when they're reachable.
- **Transport**: the token arrives via the canonical `x-scoped-token` header
  or the `scoped-access-token` cookie (set by `useScopedAccess`/redeem —
  the cookie is what makes SSR work).
- **PIN-protect a single page**: create a grant on `('page', pageId)` via
  crouton-auth's `upsertScopedGrant`, set the page's `requiredScope` to match,
  and have the visitor redeem at `/api/auth/scoped-access/redeem`. No domain
  package involved.

## Footer System

The package includes a footer page type (`pages:footer`) that uses the block editor for content and renders inside Nuxt UI's `UFooter` component.

### How It Works

1. Create a page with type "Footer" in the admin — uses block editor
2. `<CroutonPagesFooter />` in the public layout fetches and renders it automatically
3. Renders nothing if no footer page exists — safe to include unconditionally

### useFooterPage() Composable

```typescript
const { footer, content, isLoading, refresh } = useFooterPage()
// footer: raw page record (or null)
// content: localized block content string
```

### Custom Footer Layouts

Apps that need custom footer styling (e.g., branded layouts) can:
1. Use `useFooterPage()` directly and render with their own component
2. Register custom blocks via `croutonBlocks` in `app.config.ts`
3. Or use the default `<CroutonPagesFooter />` which wraps content in `UFooter`

### Page Type Properties

The footer page type uses `hasBlockContent: true` — a flag on `CroutonPageType` that tells the editor to show the block editor for non-regular page types. Also uses `singleton: true` to indicate only one should exist per team.

## Custom Domain Support

The package includes automatic custom domain resolution via a Nitro plugin (`server/plugins/domain-resolver.ts`).

### Public site recipe

Use this when one team wants a small public site, in one language, on its own domain.
Three pieces — nothing else to configure:

1. **Team routing — the default.** Leave `routingMode` unset (or `'team'`). The package's
   public page routes, the editor, the nav edit pencil and sign-in all keep working unchanged.
2. **Connect the domain to the team.** In admin at `/admin/[team]/team/domains`, add the
   domain, verify it, and point its DNS at the app. On that domain every non-app address
   belongs to the team, and `/` is the team's home page. List the app's own hosts in
   `croutonPages.appDomains` so they are never treated as a team domain.
3. **`croutonPages.hideLocaleInUrl: true`** with exactly one locale in `crouton.config.js`
   (the build fails otherwise). Addresses carry no language (`/about`, not `/en/about`),
   and a `/en/about` link forwards (302) to `/about`.

Sign-in, admin and the editor stay on the app's own address — `/auth/*` and `/admin/*`
are never rewritten on a connected domain. Signing in *on the domain itself* shows
crouton's start page behind the sign-in pop-up (an in-app navigation to `/` resolves to
the start page; a fresh load of `/` shows the team's home page), so recommend that
editors sign in on the app's address.

**Escape hatches** — each has a cost:

- `routingMode: 'locale'` — removes the package's public page routes, so the app must
  provide `[locale]/[...slug].vue`. Links drop the team, and `/` redirects to
  `/{defaultLocale}/`. See [Locale Routing Mode](#locale-routing-mode).
- `routingMode: 'custom'` — removes the package's public page routes and adds no redirect,
  so the app owns every public address. Package links (nav, `usePageLink`, the editor's
  "view page") point at team-less addresses only the app's routes can serve, and an app
  route at `/` replaces the page crouton-auth's `/auth/login` opens the sign-in pop-up on.
  This is what broke sign-in and editor links in kdm's first attempt (PR #4166).

### How It Works

```
Custom Domain Request:
booking.acme.com/about
    │
    ▼
domain-resolver.ts (Nitro plugin)
    │
    │  looks up 'booking.acme.com' in domain table
    │  finds: organizationId → org with slug 'acme'
    │
    ▼
Rewrite (team routing mode): every non-app path gets the team prefix
  /about → /acme/about, /en/about → /acme/en/about, / → /acme
  left alone: the app's own top-level pages (from the page tree: /admin, /auth,
  /account, /onboarding, …), /api, /_*, static files, /acme/…
    │
    ▼
No locale? the page forwards 302 to /<defaultLocale>/about (plain address)
    │
    ▼
[team]/[locale]/[...slug].vue renders
```

In the browser, links carry the team and `app/router.options.ts` installs a
history (`app/utils/team-host-history.ts`) that strips it from the address bar
and every `href`. Locale/custom routing mode: unchanged.

### useDomainContext() Composable

```typescript
const {
  isCustomDomain,    // Whether request is from custom domain
  isLocaleMode,      // Whether locale routing mode is active
  resolvedDomain,    // The custom domain hostname
  resolvedTeamId,    // Team ID from domain lookup
  resolvedTeamSlug,  // Team slug from domain lookup (null off a connected domain)
  appSegments,       // The app's own top-level page addresses, left untouched on a connected domain
  hideTeamInUrl,     // true on custom domains OR locale mode (canonical URLs, team UI — not router links)
  isTeamHost,        // true on a connected domain in team routing mode
  hideTeamInLinks,   // true only in locale/custom mode — drives router links
  hideLocaleInUrl,   // true when croutonPages.hideLocaleInUrl is on in team mode — links and pages drop the locale (/acme/about)
  hostname,          // Current hostname
  isAppDomain        // Whether hostname is known app domain
} = useDomainContext()
```

### useNavigation() Composable

```typescript
const {
  navigation,        // Hierarchical navigation tree
  flatNavigation,    // Flat list of all nav items
  isLoading,         // Loading state
  currentPage,       // Current active page
  isActive,          // Check if nav item is active
  refresh,           // Refresh navigation data
  team               // Current team slug
} = useNavigation()
```

A collection binder's items are children of the binder, after its real child pages: titled in the current page language (`useT().tContent` on the collection's display title, then `title`/`name`/id), linked under the binder's path in that language, in the order the binder's own page lists them (same `sort`/`order` params, `binderListParams()` in `app/utils/binder-groups.ts`). They rebuild when the language changes without a new request. The lists are loaded with `useAsyncData` (key `crouton-pages:nav-binders:<team>`), so the server waits for them and the browser reuses the result; every `useNavigation()` on a page shares one request per binder. Only `id`, `order`, `title`, `name`, the display title field, `slug`, the filter field and per-language title/slug go into the page data (`navBinderRow()` in `app/utils/binder-groups.ts`). A non-public binder's team request carries the visitor's cookie on the server; a failed list leaves that binder without items. After a page change the page list refreshes first, then the binder lists (#5723). `CroutonPagesNav` draws two levels, so a binder nested under another page has its items in `navigation`/`flatNavigation` but not in the menu.

### Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  runtimeConfig: {
    public: {
      croutonPages: {
        // Domains to skip (not custom domains)
        appDomains: ['myapp.com', 'staging.myapp.com'],
        // Enable debug logging
        debug: false,
        // Routing mode: 'team' (default), 'locale' or 'custom' — see Public site recipe
        routingMode: 'team',
        // Team mode, one-locale apps only: drop the locale from public URLs (/acme/about). Build fails if more than one locale.
        hideLocaleInUrl: false,
        // Default locale for root redirect in locale mode
        defaultLocale: 'en'
      }
    }
  }
})
```

### Locale Routing Mode

For single-team sites, locale mode removes the team slug from public URLs and lets the app provide its own page routes:
- `/nl/about` instead of `/myteam/nl/about`
- `/` redirects to `/{defaultLocale}/`
- Admin/API/auth routes are unaffected
- crouton-pages does NOT register public page routes — the app provides `[locale]/[...slug].vue`

The server plugin sets `event.context.routingMode = 'locale'` which makes `useDomainContext().hideTeamInLinks` (and `hideTeamInUrl`) return `true`, so all navigation links automatically omit the team slug.

### Domain Setup

1. Add domain to team in admin (`/admin/[team]/team/domains`)
2. Add DNS TXT record for verification
3. Verify domain via UI
4. Point domain DNS to your app
5. Requests to that domain automatically resolve to the team

## API Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/teams/[id]/pages` | GET | List published pages (for navigation) |
| `/api/teams/[id]/pages/[...slug]` | GET | Get one page (drafts only for `pages:edit`, #5383) |
| `/api/public/[team]/[collection]` | GET | Public collection list (no auth, not cached; leaves `blocks` fields out, column and translations, #5645) |
| `/api/public/[team]/[collection]/[itemId]` | GET | Public collection item detail (no auth, not cached) |
| `/api/teams/[id]/pages-unsaved` | GET | Team members: ids of pages whose live co-editing copy holds text that differs from the last save (`{ live: 'ok', pageIds, truncated? }` or `{ live: 'unavailable', pageIds: [] }`); one room-list call; only with crouton-collab (`server-collab/`, #5863). A page stored as HTML is never reported until saved once in the block editor. Read by the page list via `usePagesUnsaved` (#5891). |

`pages-unsaved` rule (`server-collab/pages-unsaved.ts`, `unsavedPageIds`): starts from the team's page rows (a room of a deleted page or another team never counts); only pages with a block editor (regular, or a page type whose full id `<appId>:<pageTypeId>` has `hasBlockContent`, `blockEditorPredicate`); per `content-<locale>` fragment of the page's room, a language counts when the fragment has content (one empty paragraph is empty), its saved text is a TipTap doc or nothing, and `isLiveContentUnsaved` says they differ. A corrupt room skips that page with a warning. `truncated: true` (logged) when the co-editing service cut its list. `yjs` is an optional peer of crouton-pages, used only by `server-collab/pages-unsaved*.ts`. Tests: `test/pages-unsaved-rule.test.ts` (the 17-row table), `test/pages-unsaved-route.test.ts`.

The page write APIs under `/api/teams/[id]/pages-pages` (POST create, PATCH `[pageId]`, DELETE `[pageId]`, PATCH `reorder`, PATCH `[pageId]/move`) require `requireCan(event, 'pages:edit')` (#4711) — owner/admin by default; a plain member is refused 403. Give members page editing with `teams.roles: { member: ['pages:edit'] }`. Reads (`GET pages-pages`) stay open to any member; `GET [pageId]/versions/[versionId]` (a kept text copy, #5070) also needs `pages:edit`.
POST / PATCH `[pageId]` / DELETE `[pageId]` record one Activité entry each after a successful save (`crouton:activity`, `collection: 'pagesPages'`, before = plain table row (on PATCH trimmed as below), awaited; a hook failure is logged, never fails the save; nothing on a refusal; reorder/move not recorded, #4785). POST and PATCH also pass `metadata.locales`: on create the languages with a title; on PATCH only the languages whose title/slug/content/SEO title/SEO description really changed, or that were added or deleted (undefined, null and '' count as the same; key omitted when none changed, #4934); content is compared by meaning (`isLiveContentUnsaved`, so the live doc's spelling doesn't count; a non-doc text falls back to a plain compare). PATCH always passes `metadata.itemTitle` (the changed language's title when exactly one changed, else the default locale's, else the first titled entry). PATCH (and Claude's `save_page`) also pass `metadata.fields`, the changed fields in the unsaved card's shape (see Kept copies, #5798). The hook gets trimmed copies of before/after, without the flat `title`/`slug`/`content`/`seoTitle`/`seoDescription` (`translations` carries them) and without columns empty on both sides; the database write and the returned row are unchanged (#5013). Tests: `test/page-activity.test.ts`.

### Public Collection Endpoints

Collection-binder pages with `visibility: 'public'` and `status: 'published'` automatically expose their bound collection via unauthenticated endpoints. These endpoints:
- Resolve team by slug or ID
- Validate a published public binder exists for the requested collection; serve only the items at least one such binder shows (`config.filter`, `binderShowsItem`; lookup shared in `server/utils/public-binders.ts`) — the item endpoint 404s otherwise (#4426)
- Resolve the collection's queries through `resolveQueryRegistry` (`@fyit/crouton-core/shared/utils/query-registry`): the app's generated `server/utils/crouton-query-registry.ts` PLUS the entries each owning package registers at runtime (sales, bookings, pages, assets — `server/plugins/query-registry.ts`), app winning on a clash (#2309). `pagesPages` itself is registered the same way
- Filter items to `status: 'published'` only
- Strip internal fields via `server/utils/strip-internal-fields.ts`: audit ids (`createdBy`, `updatedBy`, `owner`, `userId`) and every joined user object (`ownerUser`, `createdByUser`, …), recursively through hydrated FK rows and arrays — the registry functions are the admin queries, which join staff emails. Only the public-safe collections of each package are registered at all (see each package's `server/query-registry.ts`)
- Are not cached (plain handlers, #5473/#4427): Nitro's cached handler makes concurrent identical requests share one promise, which hangs on Workers, and a saved edit would stay stale for minutes. Test: test/public-list-concurrent.test.ts

- Refuse (404, before any query) a collection whose generated `<X>Access` declares `list: 'own'` (members see only their own rows) — the public handlers cannot scope by user, so such a collection is never served publicly. Collections with no access info behave as before. The item endpoint's rules live in `server/utils/binder-item.ts` (`findBinderItem`, shared with the binder item page route, #5296)

The `CollectionBinderRenderer` auto-switches to public endpoints when not in `/admin/` and the page visibility is `'public'`. On every other visibility (members, admin, hidden, scoped) it reads the team `?ids=` route, so items of a hidden or scoped binder need a member session; without one the item address answers 404. The page collection block (`Blocks/Render/CollectionBlock.vue`) does the same outside `/admin/`: it reads `/api/public/<team>/<collection>` and cuts it to its page size — on the server: it awaits `usePageLink().ready`, then loads the list with `useFetch` (key = team + collection + page size, rows cut in `transform`), so the items and their links are in the page's HTML and the browser doesn't ask again. On public pages it is not wrapped in `<ClientOnly>`; admin views keep `<ClientOnly>` and the members' query (`isClientOnlyBlock`, `app/utils/block-display.ts`, #5517). Tests: `test/collection-block-server-load.test.ts`, `test/block-client-only.test.ts`; with no binder for the collection it shows visitors nothing (in admin views, a hint). An item page renders the collection's own `{Name}Detail`, else `CroutonPagesItemFallback` (title, subtitle, image, `blocks` fields, back link only) — never the admin `CroutonDetail`, for visitors and signed-in editors alike; a designed item page is epic #4414.

Grouped by a reference field (`config.groupBy` listed in the collection's `references`), each group is headed by the referenced item's title in the page language (translation, then base `title`, then `name`, then id) and ordered by its `order` (`app/utils/binder-groups.ts`, #4449).
`config.filter = { field, value }` (a single-value reference field and the referenced id) limits the binder to matching items — page, menu, item addresses and public API all use `binderShowsItem` (`app/utils/binder-groups.ts`); a broken filter shows nothing (#4426). Editors set it in the Content tab (`Editor/ContentBinderConfig.vue` + `ContentBinderFilterValue.vue`, rules in `app/utils/binder-filter.ts`): one option per single-value `references` field with a registered target; changing the collection or choosing «All items» removes `filter` (#5574).

## Demo Seeding (`@fyit/crouton-pages/seed`)

Part of the composable seeding system (epic #82, contract in
`@fyit/crouton-core/shared/seed`). Exports:

- `createPageWithBlocks(ctx, { slug, locale, title, blocks, visibility, ... })` —
  upserts a `pages_pages` row whose `content` is a `{ type: 'doc', content: blocks }`
  TipTap doc (mirrored into `translations.<locale>.content` and base `content` so
  both the renderer and the scoped-access derive-scope hook see the blocks).
  Idempotent by a stable `seed:page:<team>:<slug>` id. The seed runner injects this
  onto `ctx.createPageWithBlocks`, so a block package (e.g. crouton-sales) can seed
  a demo page only when crouton-pages is present.
- `provider` (id `pages`, `dependsOn: ['auth']`) — seeds crouton-pages' own demo
  page (Welkom) — or, when the runner passed the app's `crouton.pages.json` via
  `setAppPages(entries)`, those pages instead (nested via `parent`, all locales in
  `translations`, stable `seed:page:<team>:<slug>` ids) — and materializes any
  `registerDemoPage(...)` builders.
- `setAppPages(entries | null, { warn })` — the switch the seed runner always calls
  before the providers run (#5265): entries replace Welkom, `null` seeds Welkom.
- `seedAppPages(ctx, entries, warn)` — upserts the app pages parents-first
  (`parentId`/`path`/`depth` like the create endpoint), base title/slug/content from
  `translations[ctx.locale]` (else the first locale, with a warning). Skips with a
  warning: no slug/translations, duplicate slug, unknown parent, parent loop, child
  of a skipped page, a default-language slug another page already uses.

## Dependencies

- **Extends**: `@fyit/crouton-core`, `@fyit/crouton-editor`
- **Uses**: Collection tree/sortable for admin page list
- **Uses**: Domain table from `@fyit/crouton-auth`

## Dashboard Deprecation

The pages package replaces the dashboard with a pages-based system:

| Before (Dashboard) | After (Pages) |
|--------------------|---------------|
| `/dashboard/[team]` | `/[team]` (homepage page) |
| `/dashboard/[team]/bookings` | `/[team]/my-bookings` (page type) |
| `/dashboard/[team]/settings/*` | Keep (user settings still valid) |
| Collections in dashboard | Moved to `/admin/[team]/crouton/` |

### Migration

1. Install `nuxt-crouton-pages` layer
2. Generate the migration: `pnpm db:generate` (the `pages` collection ships with the package)
3. Create pages in admin: `/admin/[team]/workspace`
4. Enable redirect (optional):

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  runtimeConfig: {
    public: {
      croutonPages: {
        redirectDashboard: true // Redirect /dashboard/[team] → /[team]
      }
    }
  }
})
```

### What Stays in Dashboard

- `/dashboard/[team]/settings/*` - User account settings (profile, security)
- Settings are user-focused; admin settings are at `/admin/[team]/settings/`

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
```
