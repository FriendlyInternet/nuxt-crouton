# CLAUDE.md - @fyit/crouton-core

## Package Purpose

Core CRUD layer for Nuxt applications. Provides composables, components, and server utilities for building data-driven admin panels with team-scoped access, nested forms, and smart caching.

**One layer to extend:** `@fyit/crouton-core` bundles i18n, auth, and admin (it extends `@fyit/crouton-i18n`, `@fyit/crouton-auth`, `@fyit/crouton-admin`) and registers `@nuxthub/core`, `@nuxt/ui`, `@vueuse/nuxt`, `@nuxt/image`, `@nuxtjs/seo` itself. An app switches crouton on by **extending** it — `extends: ['@fyit/crouton-core', '@fyit/crouton-pages', './layers/shop']` — and adds each addon package the same way. There is no crouton entry in `modules` (the optional `@fyit/crouton-devtools` is the only one); `crouton.config.js` `features` is generation input, not a package switch (#2286).

## Auto-Included Packages

When you extend `@fyit/crouton-core`, you automatically get:

| Package | Provides | Routes |
|---------|----------|--------|
| `@nuxthub/core` | Database (D1/SQLite), KV storage, blob storage, multi-vendor support | None |
| `@fyit/crouton-i18n` | Translation system (`useT`), DB-backed translations, team overrides | None |
| `@fyit/crouton-auth` | Authentication, teams, sessions, OAuth, passkeys, 2FA | `/auth/*` |
| `@fyit/crouton-admin` | Super admin dashboard, user/team management, impersonation | `/super-admin/*` |

**Order matters:** NuxtHub loads first (provides database), then i18n (provides translations), then auth (uses both), then admin (uses all).

### Simplified Setup

```typescript
// nuxt.config.ts - BEFORE (manual)
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-auth',
    '@fyit/crouton-admin',
    '@fyit/crouton-i18n',
    '@fyit/crouton-bookings',
  ]
})

// nuxt.config.ts - AFTER (auto-included)
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',      // Includes auth, admin, i18n
    '@fyit/crouton-bookings',  // Optional apps
  ]
})

## Key Files

| File | Purpose |
|------|---------|
| `shared/seed/` | Composable seeding contract + runner core (`SeedProvider`, `SeedContext`, `buildUpsert`, `seedId`, `collectSeedSql`) — exported at `@fyit/crouton-core/shared/seed` |
| `shared/utils/query-registry.ts` | The process-wide server query registry (#2309): `registerCollectionQueries` (a package's Nitro plugin merges its collections in), `resolveQueryRegistry` (package entries + the app's generated `queryRegistry`, app wins), `collectionQueries` (one entry from a lazy queries import + the `getAll<Name>`/`get<Name>ByIds` stem). Exported at `@fyit/crouton-core/shared/utils/query-registry`; consumed by crouton-pages' public collection endpoints |
| `server/utils/encryption.ts` | AES-256-GCM encryption for storing third-party secrets at rest |
| `server/utils/teamRefs.ts` | `assertRefsInTeam(db, teamId, refs)` — 400 `Invalid reference: <field>` when a referenced id (single or array) is missing or belongs to another team; generated queries expose `assert<X>References` that calls it, and generated POST/PATCH call that before the write (#3378) |
| `server/utils/tiptap-renderer.ts` | Server-side TipTap JSON to HTML conversion (auto-imported by Nitro) |
| `app/composables/useCrouton.ts` | Modal/slideover state management (nested up to 5 levels); the stack also holds `'block'` entries (`openBlockPanel(title)` → id or `null` at the limit) — Form.vue doesn't draw them but counts them for slideover levels, they share the 5-entry limit and top-first close order, and `showCrouton` ignores them. A failed `open()` fetch removes only its own entry (#4988). After a successful update of the item the top side panel is editing, the next no-argument `close()` keeps it open once (`justSaved`, set by `app/plugins/crouton-keep-open.client.ts` → `app/utils/keep-open-after-save.ts`); modal/dialog, create, delete and `close(id)` close as before (#5079) |
| `app/composables/useCollectionQuery.ts` | Async data fetching with query-based caching |
| `app/composables/useCollectionMutation.ts` | Create/update/delete with auto cache invalidation |
| `app/composables/useMutationListener.ts` | Listen to `crouton:mutation`; the listener is removed when the calling component/scope ends — use this in components and per-screen composables, never bare `nuxtApp.hook` |
| `app/composables/useCollections.ts` | Collection config registry from `app.config.croutonCollections`; optional `labelSingular` (i18n key) gives form titles and the save button a translated singular name, falling back to the English name from the key (#4768) |
| `app/composables/useSortableOn.ts` | `useSortableOn(ref, options, enabled?)` — starts SortableJS on a template ref only once the element exists, rebuilds it when the element is replaced, destroys it when it goes away; a failed start toasts `tree.dragUnavailable` (#4643). Used by TreeView, TreeNode, KanbanColumn |
| `app/theme/disabled-button.ts` | Shared disabled `UButton` look (#4329): `ui.button.compoundVariants` in `app/app.config.ts` make a disabled button of any colour neutral (`bg-elevated`, `text-muted`, grey ring) for the six standard variants only; loading buttons and themes' named variants keep their own look |
| `app/composables/useCroutonShortcuts.ts` | Keyboard shortcuts for CRUD operations — no caller today; its Escape close does not ask the leave guard (#5911) |
| `app/composables/useCollectionSelection.ts` | Which record of a collection is open, and where (#2598). Pure `createCollectionSelections({ open, containerFor })` (one selection per collection: `itemId`/`mode`/`sessionKey`, `act`, `attachEditor`, `saved`/`deleted`/`cancelled`) + Nuxt glue: `provideCollectionSelections()` (call once per page), `useCollectionSelections()` (inject, or a private set = overlay behaviour), `provideSelectionItemActions(collection)` (route child rows' actions to it). A mounted editor `attachEditor()`s → rows open in it; none → the collection's overlay; delete always a modal. Used by `CollectionViewer` (inline mode) and crouton-layout's List/Form blocks |
| `app/composables/useCollectionExport.ts` | CSV/JSON export for collection data |
| `app/composables/useCollectionImport.ts` | CSV/JSON import with column mapping, validation, and batched POST; columns match a field's name or label (#4511) |
| `app/composables/useDisplayConfig.ts` | Resolves display config (title/subtitle/image/badge/description) with auto-inference; auto-inference never picks a `blocks` field (#5645) |
| `app/app.vue` | Root app; `titleTemplate` = "<page> \| <site.name>" from `useSiteConfig()` (bare page title when no `site.name`; never the team slug, #4421); mounts `LazyCroutonForm` only while `croutonStates` is non-empty, so visitors never download the form container (#4429) |
| `modules/app-ui-colors.ts` | Writes `#build/crouton-app-ui-colors.mjs` with the root app's own `app.config` `ui.colors` (not layers, not Nuxt UI defaults); crouton-admin's team theme uses it as the fallback when a team saved no colours (#6063); tested in `tests/app-ui-colors-template.test.ts` |
| `modules/editor-no-prefetch.ts` | Build-only: finds client chunks holding editor (TipTap/ProseMirror) or live-sync (Yjs) code and turns their `<link rel="prefetch">` off in `build:manifest`, so visitors don't download them when the page goes idle (#4429). Preload and on-demand loading are untouched |
| `modules/hub-schema-chunks.ts` | Copies every `.mjs` NuxtHub writes to `<buildDir>/hub/db` (except `schema.mjs`, which NuxtHub copies) into `node_modules/@nuxthub/db`, then fails naming any `./` import still missing — NuxtHub copies only `schema.mjs`, so a split schema crashed the first start after `generate` and clean builds (#5597). Delete once `@nuxthub/core` copies all its files |
| `app/components/Collection.vue` | Multi-layout display (table, list, grid, tree, kanban); `emptyText` (or the enclosing `CollectionViewer`'s, same collection only) replaces the general empty text in table/list/grid/cards — in table only when there are no rows at all, a search with no matches keeps the general text (#5310) |
| `app/components/CollectionViewer.vue` | `CroutonCollectionViewer` — a collection's admin page: `CroutonPageHeader`, layout switch, the generated List, inline editor. Props: `collectionName`, `defaultLayout?`, `emptyText?` (own "nothing here yet" text, passed down to its `CroutonCollection` via `CROUTON_VIEWER_EMPTY_KEY`, #5310) |
| `app/components/Kanban.vue` | `CroutonKanban` — kanban layout (one `CroutonKanbanColumn` per group, SortableJS drag). `readonly` (default off, #4348): no dragging, no `move`, no Edit/Delete on default cards; clicks still emit `select` |
| `app/components/FormRepeater.vue` | `CroutonFormRepeater` — repeatable rows (SortableJS drag). Each row has a ⋮ menu with Move up / Move down / Remove; drag and menu share one `moveItem`, focus returns to the moved row's menu, and a hidden `aria-live` line announces the new position (#4470) |
| `app/components/CollectionSkeleton.vue` | `CroutonCollectionSkeleton` — layout-aware shimmer (table/list/grid) used as the `<Suspense>` fallback in `CollectionViewer` so the viewer reveals the populated result at once instead of flashing a loader + filling in row-by-row |
| `app/components/Form.vue` | Main CRUD form handler with nested modal support. Side-panel (slideover) forms render in `CroutonPanel` (#5047); `levelOf` counts slideover and block entries before them for the `level`. Resolves the form by canonical name `<Layer><Plural>Form` (`app/utils/form-resolver.ts`, lazy via the build-time map) — no per-collection setting. To replace one, add `app/components/<Layer><Plural>Form.vue` (or `…List.vue`) in the app; it wins, delete it to revert (docs: `5.customization/2.eject.md`). Slideover and modal edit forms show a History button (`i-lucide-history`) when Activité is installed, the form edits a saved item, and the collection config doesn't set `history: false`; it mounts one `CroutonPanel` with `CroutonActivityItemHistory` on tap, so it opens above the form by open order (rule: `app/utils/item-history.ts`, #5037). Both headers carry an empty `[data-crouton-form-actions]` target (panel `#primary`; modal `#actions` in a `ms-auto me-8` group so it clears the absolute ✕) that `CroutonFormActionButton` moves into (#5065); modal body `p-3 sm:p-4` + `--crouton-panel-pad`; dialog forms unchanged. Closing a modal or side-panel form by ✕/Esc/outside tap asks through that form's `useLeaveGuard` (registered through `useRecordFormGuard` (by `CroutonFormActionButton`, or by a form with its own Save button such as `CroutonAssetsForm` update, #5911) via `recordFormGuardKey`, `app/utils/record-form-guard.ts`) when it has touched changes; `close()`/`closeAll()` from code never ask; dialog forms unchanged (#5712, `tests/components/Form.leave.test.ts`) |
| `app/components/FormLayout.vue` | `CroutonFormLayout` — form shell: `tabs` + `navigationItems` render `CroutonTabs` (red `●` badge on tabs with `tabErrors`), `#main` gets `activeSection`; optional `#sidebar` (column from `@lg`, accordion below). Tabs are `flush` when there's no sidebar, so the strip reaches the panel edges; 16px gaps (#5065) |
| `app/components/FormActionButton.vue` | `CroutonFormActionButton` — the form's submit button. Inside a record-form side panel or modal (a `[role=dialog][data-slot=content]` with a `[data-crouton-form-actions]` target) an update/create button teleports into the header on mount: small 💾 (`common.save` / `common.create`, word from `sm`), submits its form via `form=<UForm id>`, ⚠ outline on validation errors. Delete, or no target / no form → renders in place as the full-width button; `$attrs` (e.g. `class="flex-1"`) go to the in-place button only (#5065). On an update form inside a `UForm`, Save is grey (`neutral`/`soft`, still clickable) while the values equal the baseline taken on mount / first pointerdown or keydown / after a matching `crouton:mutation` update, green otherwise (`app/utils/form-changed.ts`, #5132). The same compare feeds the close ask: a form counts as changed only after a pointerdown/keydown inside it and a difference from the baseline (create forms also retake it on first touch, look unchanged). Inside Form.vue it creates the form's leave guard (`routeGuard: false`); its save submits the form and waits for Nuxt UI's form `loading` to end (`submitAndWait`) (#5712) |
| `app/composables/useCollectionFormLabel.ts` | `formName(collection)` / `formTitle(action, collection)` — translated singular name (via `labelSingular`) and first-letter-capitalised `form.titles.<action>`; used by Form.vue's title and `CroutonFormActionButton` (#4768) |
| `app/utils/init-form-state.ts` | `initFormState(defaultValue, activeItem)` — builds an edit form's initial state, coercing a nullable column's loaded `null` back to the form default so it never reaches the narrow client schema and silently blocks submit (#1498; the hand-written form analog of the generator's #1415 coercion). Used by `RedirectsForm` + `crouton-sales`'s `useSalesCollectionForm`. |
| `app/utils/scroll-row.ts` | `SCROLL_ROW_X` (auto-imported) — the classes for a row that scrolls sideways only (tab bars, chip strips). Use it instead of a bare `overflow-x-auto`, which also scrolls vertically; `scripts/check-runtime-cost.mjs` kind F flags a new bare tab row (#4330). Used by crouton-bookings `BookingCreateCard`, crouton-sales `CategoryTabs`. |
| `app/utils/active-tab-label.ts` | `activeTabLabel(tabs, path)` (auto-imported) — label of the tab matching the route (exact / prefix, longest wins); TabsPanel's bar title (#4677). Related: crouton-core's `app.config.ts` sets `ui.dashboardNavbar.slots.root: 'max-sm:h-12'`, so every dashboard navbar is 48px below `sm` (64px from `sm`). |
| `app/components/Detail.vue` | `CroutonDetail` — Generic detail view using display config and runtime field metadata; the header title/subtitle read the item's translation in the current language first (`useT().tContent`, #4421) |
| `app/components/DefaultCard.vue` | `CroutonDefaultCard` — Display-aware card (title/image/badge from display config; title, subtitle and description in the page language via `tContent`, #5491) |
| `app/components/ItemCardMini.vue` | `CroutonItemCardMini` — Display-aware mini card for references and lists |
| `app/components/ShortcutHint.vue` | Visual keyboard shortcut badges (`<kbd>` elements) |
| `app/components/ExportButton.vue` | Ready-to-use export dropdown button |
| `app/components/ImportButton.vue` | Ready-to-use import button with file picker |
| `app/components/ImportPreviewModal.vue` | Multi-step import preview with mapping, validation, and progress; read, mapping and import errors and failed rows (by file row number) show in the dialog (#4511) |
| `app/components/SubBar.vue` | `CroutonSubBar` — Thin **presentational** secondary bar that sits under a primary toolbar/header: a bordered, padded horizontal strip with `#leading` / default / `#trailing` slots, optionally `sticky` over a scrolling container (`bordered` prop, default true). **`auto-hide`** (implies sticky) slides it up on scroll-down and reveals it on scroll-up — a capture-phase scroll listener tracks whichever ancestor actually scrolls, so the bar must live INSIDE that scroll container. `flush` bleeds out by `--crouton-panel-pad` (set by `CroutonPanel` / the record-form modal body) and re-insets the content by the same amount; with no variable set it does nothing (#5065). Owns ONLY layout (spacing, divider, bg, sticky) — **never** the tabs/filter/dropdown logic it hosts (that's slot content; a `mode="tabs\|filters"` prop would be the smell to stop). A tab strip inside it scrolls sideways itself (`CroutonTabs`, `SCROLL_ROW_X`). Consumers (#307): `CroutonTabs` (record forms via `CroutonFormLayout`), and — planned — sales settings tabs + the orders filter bar. |
| `app/components/Tabs.vue` | `CroutonTabs` — the one tab strip (#5058): `UTabs` (`content=false`, `size=sm`) on a `CroutonSubBar sticky auto-hide` (`bar=false` for bare tabs). Props `items` (`TabsItem[]`, badges ok), `v-model`, `bar`, `flush` (passed to its `CroutonSubBar`). Look from app config `croutonTabs.variant` (`'link'` default \| `'pill'`, type `CroutonTabsVariant` in `app/types/tabs.ts`, default set in `app/app.config.ts`); no screen passes its own variant. List scrolls sideways via `SCROLL_ROW_X`; `link` uses `border-b-0` + indicator `bottom-0` so the underline isn't clipped (the SubBar's `border-b` is the one line); labels always show next to their icons, also on a phone (the strip scrolls sideways instead). Forwards only the `default` slot (UTabs' label slot, `{ item, index }`), e.g. to put a marker on each label (#5139). Used by `CroutonFormLayout`, the pages sidebar (`Workspace/SidebarTabs.vue`) and the page editor (`Workspace/Editor.vue`). |
| `app/components/FilterButton.vue` | `CroutonFilterButton` — **presentational** Filters button (`i-lucide-filter`) + active-count `UBadge` (shown only when `activeCount > 0`; the button's `aria-label` includes the count) + panel: `UPopover` ≥768px, a bottom `UDrawer` below (as `CroutonActivityFilters`) (narrow: icon + count only, `aria-label` keeps the text; the drawer content keeps clear of the user pill via `pb-(--crouton-pill-space)`, #5077) (VueUse `useMediaQuery` held false until mounted, so SSR hydrates the popover branch). Props `activeCount` (required), `label?` (default `filters.label`). Slots: default = the filter controls, optional `#actions` — header actions top right on the "Filters" title row: the drawer header on narrow, a title row at the top of the popover on wide (e.g. a Clear filters button using `filters.clearAll`, #5211). Owns **no** filter logic — the parent computes the count and fills the slots. Consumer: pages workspace sidebar (#4640). |
| `app/components/TabsPanel.vue` | `CroutonTabsPanel` — **the** shell for an admin section with several pages (#2380); use it instead of hand-rolling `UDashboardPanel` + `UDashboardNavbar`. Props: `title`, `tabs` (`NavigationMenuItem[]`, flat or grouped; not rendered — only names the active page), `maxWidth?` (default `max-w-5xl`, left-aligned), `fill?` (default `false`; opt-in — bounds the body to the panel height with `overflow-hidden` so the page owns its scrolling; used only by the bookings overview). Default slot = the tab's page (`<NuxtPage />`). One top bar: sidebar toggle/collapse + the active page's name (`activeTabLabel`, falls back to `title`); no section label (#4929). **No tabs at any width** — the side menu lists every page (#4677). 48px below `sm`, 64px from `sm`. **Gutter convention:** the body adds no padding — each tab page owns it with `p-4 sm:p-6` (16/24px = the top bar's inset; `CroutonCollectionViewer` already matches). Consumers: crouton-admin `team.vue`, crouton-bookings `bookings.vue`, crouton-sales `sales.vue`. A child page with `definePageMeta({ pageHeader: true })` gets no bar and no `maxWidth` wrapper; it draws its own `CroutonPageHeader` (crouton-admin Team › Leden, #4749; Omleidingen, Uitnodigingen, Rollen, #4836). |
| `app/components/PageHeader.vue` | `CroutonPageHeader` — **the** one page bar for admin pages (#4749), on `UDashboardNavbar`. Props: `title`, `meta?` (muted text after the title), `actions?` (`PageHeaderAction[]` from `app/types/table.ts`: `{ label, icon, color?, onClick, disabled?, loading? }`). Slots: `#leading` (replaces the sidebar button, turns the navbar ☰ off), `#controls` (before the actions, e.g. a layout switch). From `sm` actions are icon + label buttons; below `sm` icon-only (aria-label = label), past 3 the first 2 + a ⋯ menu. One ☰: inside `CroutonTabsPanel` it draws no sidebar button unless the route has `pageHeader: true` meta. Root is `sticky top-0` + `data-crouton-sticky-top`. Used by `CroutonCollectionViewer` and the Team pages Leden, Omleidingen, Uitnodigingen and Rollen. |
| `app/components/FullscreenHeader.vue` | `CroutonFullscreenHeader` — the top row of a full-screen pop-up (#5197): 40px, ← (`UButton` ghost neutral sm `i-lucide-arrow-left`, `aria-label` `common.back`, same as the page editor) + `title` (truncated); emits `back`; `#actions` slot at the right end. No border (the `UModal` content's `divide-y` draws the line) and no safe-area padding (the modal content owns it). Consumers: crouton-bookings admin full-screen bookings view; CroutonPanel and the kassa full screen will follow (owner, 15 Dec). |
| `app/composables/useTabsPanel.ts` | `provideTabsPanel()` (called by `CroutonTabsPanel`) and `useInTabsPanel()` (read by `CroutonPageHeader`) — the `CROUTON_TABS_PANEL_KEY` flag behind the one-☰ rule (#4749) |
| `app/components/Panel.vue` | `CroutonPanel` — the shared side panel (wraps `USlideover`); used by Form.vue's record forms (#5047) and crouton-layout's folded blocks (#5015). Props: `v-model:open`, `v-model:expanded`, `title`, `description?`, `side` (default right), `level`, `portal` (default true); slots `actions`, `primary` (between Expand and ✕; Form.vue puts Save there), `body`; emits `after:leave`. Owns the record-form look (right, max-w-2xl; expanded = full screen; body 12px on phones / 16px from sm, expanded 16px; the body sets `--crouton-panel-pad` to the same value, read by `CroutonSubBar flush`); stacks by open order — no inline z-index, no step-down (#4988). Form.vue's History panel (#5037) also uses it, mounted on tap so it opens on top. |
| `app/components/WorkspaceLayout.vue` | `CroutonWorkspaceLayout` — Reusable split-panel workspace shell (resizable sidebar + content, state machine, URL sync, mobile slideover, keyboard shortcuts). Used by crouton-pages and crouton-flow. The content slot's `sessionKey` changes on select, on create, and when a new item is saved (so an editor keyed on it remounts and joins the saved item's live room, #5463); saving an existing item keeps it. On mobile the detail opens in a full-screen `USlideover`; that slideover's box gets `--crouton-pill-space` as bottom padding, so its content ends above the user pill (#5077); the shell renders a **back bar** to dismiss it (there's no tappable backdrop). A consumer that folds its own back affordance into the detail (pages' editor toolbar) sets **`content-provides-back`** to suppress that bar and uses the **`onClose`** content-slot prop to deselect. The sidebar slot's root fills the panel under its navbar (`flex-1 min-h-0`, so a `h-full` root doesn't overflow), and its last element gets `--crouton-pill-space` as end padding on phones, so a sidebar list or footer ends above the user pill (#4571). Marks itself `data-crouton-fill`, so the admin layout keeps its fixed box on phones (#4594). Content can ask before the shown item changes (#5740): it calls `useWorkspaceLeaveGuard({ hasChanges, save, label })` (`app/utils/workspace-leave-guard.ts`, auto-imported; registers through `workspaceLeaveGuardKey`); select, create, close, the phone slide-over's dismissal, a parent `v-model` change and the content slot's `onCancel` (leaving create mode, #5775) await every registered guard and change nothing on no (a stayed `v-model` change is emitted back); `select`/`create`/`onClose`/`onCancel` return `Promise<boolean>` (`onCancel` outside create mode: false, nothing asked); with no guard registered they act at once as before (flows). |
| `app/components/StatusBar.vue` | `CroutonStatusBar` — timed messages and page notices bottom-left on admin pages (#5193), with the pill's safe-area offsets (on public pages the pill sits there; on admin pages the pill is in the side menu, #5194). Renders only while there is one and only in pill apps (`hasStatusPill(useAppConfig())`); there it is the page-notice host (`useCroutonPillHost`), so exactly one place shows each notice. Surface colour per type, Retry on a retryable error plus a close button (`common.close`, `dismiss`) on every error, a page notice's `menuItems` under a ⋮ menu (`table.actions`); on a phone a page notice spans the width (`max-sm:right-3`). `z-50` + `pointer-events-auto`, taps stopped so the open overlay stays open (#5077), except while the account sheet is open — read from `useState('crouton-account-sheet-open')`, which the pill mirrors. |
| `app/layouts/admin.vue`, `super-admin.vue` | Mount `<CroutonStatusBar />` bottom-left inside `<Teleport to="#teleports">` (outside the fixed `UDashboardGroup`), drawn above every slide-over, drawer and modal (#5077); the user pill is in `CroutonAdminSidebar`'s footer (`<CroutonUserPill placement="inline" menu-side="top" :floating-status="false" />`, crouton-auth; no-op stub in core; avatar only when collapsed, #5194), so no fixed pill and `--crouton-pill-space` stays unset on admin pages (its readers resolve to 0). A fixed pill (public pages) sets `--crouton-pill-space` on `:root` from fixed values per state (`pillSpaceCss`, 3.5rem/2.75rem + safe-area below `lg`, `0px` when hidden or from `lg` up); the layouts only read it as end padding on the page panel's body, the super-admin scroller, the collection `CroutonCollectionViewer` shows (never on embedded collections) and the last element of a `CroutonWorkspaceLayout` sidebar, so pages run to the screen's bottom and the last row still scrolls clear of the pill (#2745, #4571). Below `lg` the layouts switch to page (document) scrolling via `app/assets/css/admin-doc-scroll.css`: the panel navbar (or a `data-crouton-sticky-top` row, e.g. `CroutonPageHeader`, which CollectionViewer draws) sticks, so iOS Safari can run content behind its bottom bar (#4594). The `UDashboardGroup` frame carries `bg-default`: on fixed-box screens Safari 26 tints the area around its bottom bar from that fixed frame, and a transparent frame showed a lighter strip (#5086). Safari samples that colour only on load, so `app/plugins/crouton-theme-color.ts` (helpers in `app/utils/theme-color.ts`) sets `<meta name=theme-color>` and `<meta name=color-scheme>` from the page's real computed background on load and on every colour-mode switch, then repaints the frame on the next frame (#5199). A fixed-height tool opts out with `data-crouton-fill` (WorkspaceLayout, TabsPanel `fill`, the collection workspace view, the layout builder). Below `lg`, on admin pages `html` and `body` also carry the page colour (`var(--ui-bg)`): whatever stops above Safari's floating bottom bar (a fixed box, a short page, the ☰ menu), Safari shows body under it, so no lighter strip; and a full-height slide-over (☰ menu, page editor — the `[data-slot=content]` dialog box) runs `--crouton-under-bar` (`max(8rem, 100lvh - 100svh)`, a fixed length because Safari 26's viewport units don't measure its floating bar) past the bottom, so its own colour, not the overlay's, sits under the bar; its `[data-slot=body]` scroller (☰ list) runs under the bar and pads its end by that length, else the panel pads its own end (#5086). The old bottom `AdminStatusBar`, `useAdminStatusBar()` and the sidebar `UserMenu` footer is gone (#2424; the footer now holds `CroutonUserPill`, #5194) — status comes from `useCroutonStatus()` / `useNotify()`. |
| `app/composables/useCroutonStatus.ts` | Status feed. `refreshTeamEvents(force)` merges crouton-events rows into the feed (returns the count of new teammate rows, `null` when skipped/failed). With collab, `onRemoteChange()` (fed by `crouton:remoteChange`, debounced 1 s) refreshes at once and retries once after 2 s only if no new teammate row came back (never on request errors). `mergeTeamEvents(..., ownFloor)` keeps 3 of the 5 feed slots for own changes (own = local entries + fetched rows of the current user); with collab a separate 3-row own fetch runs beside the team fetch. |
| `app/composables/useNotify.ts` | The ONE notification sink (#2465). Every level goes to the status feed when the app has the pill (`appConfig.crouton.status === 'pill'`, set by crouton-auth) — decided from config, never from mount state; no pill → toast; `target: 'toast'` opts out. `useNotify().add()` is a drop-in for `useToast().add()`: success/info/warning/error/primary-coloured toasts without `actions` go to the feed, anything else (neutral, action buttons) stays a toast. Don't call `useToast().add()` for status messages. |
| `app/components/PillNotice.vue` + `app/composables/useCroutonPillNotice.ts` + `app/utils/pill-notice.ts` | `CroutonPillNotice` — a notice in the user pill's slide-out (#4612). A page mounts `<CroutonPillNotice v-if="…" :title :icon :color :actions :menu-items />`; while mounted the host shows it — `CroutonStatusBar` on admin pages, the pill elsewhere (exactly one host) — (no timer), timed status messages show over it for their normal life, and its `menuItems` go in the host's menu. Unlike `useNotify`, it decides from mount state: no host (no crouton-auth anywhere; off admin pages also signed out or `hideAuthControls`) → it renders a `UAlert` in place, so its actions never disappear. A host calls `useCroutonPillHost(when)` (browser-only) and renders the shown notice with `hosted`. First user: crouton-admin Uiterlijk. |
| `app/composables/useLeaveGuard.ts` + `app/components/LeaveConfirm.vue` | `useLeaveGuard({ hasChanges, save, discard?, label, routeGuard? })` — use on any screen with a Save button (`routeGuard: false` skips the route guard for use outside a page — record forms, #5712): while `hasChanges`, leaving by route asks (`CroutonLeaveConfirm`: save and continue / leave without saving / stay; sheet below `lg`, modal at `lg`+; Escape, tap outside or a swipe answers stay), closing/reloading the tab gets the browser warning; after save it goes on only if `hasChanges` turned false; `confirmLeave()` for non-route exits. One dialog at a time. Team switchers only navigate, so the guard answers before the active team changes. Tested in `__tests__/useLeaveGuard.test.ts` (#5244). |
| `app/composables/useRecordFormGuard.ts` | `useRecordFormGuard({ hasChanges, save, auto? })` → `{ register, unregister }` — a form inside Form.vue's modal/side panel registers its leave guard (label from the scope, `routeGuard: false`); outside a scope it does nothing; `auto` (default true) registers on mount / unregisters on unmount, `false` leaves both to the caller (`CroutonFormActionButton`). Tested in `__tests__/useRecordFormGuard.test.ts` (#5911). |
| `app/composables/useTeamContext.ts` | Team context access (teamId, teamSlug from route or auth) |
| `app/composables/useImageCrop.ts` | Cropperjs v2 composable for image cropping |
| `app/components/ImageCropper.vue` | Reusable image crop modal with rotate/zoom/aspect ratio |
| `app/components/ImageUpload.vue` | File picker with optional crop support |
| `app/components/QrCode.vue` | `CroutonQrCode` — renders any string (usually a URL) as an inline SVG QR code via `uqr` (zero-dep, SSR-safe). Props: `data`, `size?` (px). |
| `app/components/DeleteButton.vue` | `CroutonDeleteButton` — two-step pill delete (click arms "sure?", click again emits `confirm`; mouseleave disarms). Props: `loading?`, `expanded?` (always show the label; collapsed mode is an icon pill that expands on hover — pointer-only, so forms/touch surfaces pass `expanded`). Parent performs the delete. A `UButton` (soft, neutral→error) so themes reach it (#1410); free height + `min-h-7`: stretches to match neighbors in a `flex items-stretch` row (sales form footers pair it with `CroutonFormActionButton class="flex-1"`; delete buttons always stay in place, only update/create Save moves to the record-form header, #5065). |
| `server/api/upload-image.post.ts` | Authenticated file upload to blob storage. Type allow-list (`server/utils/upload-types.ts`): raster images + PDF/Office/text; SVG allowed (served sandboxed); HTML and video are refused (400). An empty `allowedTypes` falls back to the defaults. |
| `server/api/upload-image.delete.ts` | Authenticated file deletion. Team-scoped: only `users/<self>/` or `teams/<activeTeam>/` (`collections:manage`; owner/admin by default, #4108); `..` refused (403). Legacy un-prefixed files can't be deleted here. |
| `server/routes/images/[pathname].get.ts` | Image serving with cache headers; always `nosniff`, and SVG gets `CSP: sandbox…` + `attachment`; anything else non-raster is sent as `attachment` |
| `app/components/stubs/` | No-op stubs (`priority: -1`) for optional package components |
| `app/composables/useCroutonApps.ts` | App registry — `hasApp('assets')` for optional package detection |
| `app/types/layout-block.ts` | `CroutonLayoutBlockDefinition` (id/name/description/icon + component **string** + `kind`/`configSchema`) — the placeable-block contract (mirrors `CroutonPageType`). Plus the **sizing contract** (#710): `minWidth`/`minHeight`/`maxWidth`/`defaultSize`/`aspect`/`resize`/`density` — all optional; undeclared = fully fluid (`minWidth` 0). **Plus the fill/hug descriptor + first-class variants (#986):** `sizing?: { width, height: 'fill'\|'hug' }` (the qualitative "component decides its size"; absent ⇒ `DEFAULT_BLOCK_SIZING` (`width: 'fill'`, `height: 'hug'` — Fit unless a block says Fill, #5154); `LayoutAxisSizing`/`LayoutBlockSizing` exported here) and `variants?: string[]` (the bounded display-variant option list, parallel to the `configSchema` `variant` select, read directly by `crouton-layout`'s `deriveSizing`/`resolveVariant`). Plus `openable?: boolean` (#5532): offered by the page button row's « Bloc » picker, works with default settings; absent = not offered. Plus `joinsStore?: string` (#6011): the store whose group the block may join when the page tools place it (never starts a group; unlike `source`); read only by crouton-layout's `joinStoreGroups`. |
| `app/types/layout.ts` | `LayoutTree` / `LayoutNode` (`split` \| `leaf` \| `nested`) — the persisted "layout is data" tree. A `nested` node hosts a whole sub-layout (`{ type:'nested', layout: LayoutTree, label?, ref? }` — `ref` = the team saved block it came from (`saved-block-…`, ≤ 64 chars, kept by `sanitizeLayoutTree`, #5338)) so a page-layout's panes can be app-layouts (recursive "layouts in layouts", WS2 #871). Plus `LayoutBreakpoint` + `LayoutTree.breakpoints?` (WS5 #874) — authored min-width checkpoints that **lock upward** (per-field last-wins: `root` arrangement / `collapsed` set / `buttons` set (#5675: pane or block ids drawn as a button from that width up; folded wins) / `variants` / `collapseStyle`); resolved by `crouton-layout`'s `resolveLayoutAtWidth`. Plus `LayoutTree.exactBreakpoints?: true` (#5576): each `minWidth` counts at that exact width; absent = floored to the four sizes. Plus `LayoutCollapseStyle` (WS6 #875) — the **closed** set of pane-collapse motions (`gutter-tabs` \| `spring-drawer` \| `crt-power-down` \| `iris-portal`) with `LAYOUT_COLLAPSE_STYLES` / `DEFAULT_COLLAPSE_STYLE` / `isLayoutCollapseStyle` / `isInPlaceCollapse` (`gutter-tabs` leaves the splitter into a rail; the rest collapse in place). `LayoutBreakpoint.collapseStyle` is typed to it; the value is per-breakpoint. **Layout stores (#3650):** a leaf may name a `source` (`'id'` or `'id#copy'`); a block definition may declare a default `source` (`CroutonLayoutBlockDefinition.source`, #5206) that a leaf naming none reads (filled by crouton-layout's `makeLeaf` / `withDefaultSources`); a tree may carry `sources` options; store/feed types `CroutonLayoutStoreDefinition` / `CroutonLayoutStoreFeed` / `LayoutStoreContext` / `LayoutStoreEntry`. Plus `LayoutTree.foldedOpen?: 'page'` (#5015) — folded blocks open in a page-level `CroutonPanel` instead of inside the layout; absent = inside. |
| `app/types/block-core.ts` | `CroutonBlockCore` (#716) — the surface-agnostic projection both block registries share (id/name/description/icon/category + `renderer` NAME + `clientOnly` + `surface`). A read-side projection, **not** a base both definitions `extends` (keeps the working TipTap `croutonBlocks` shape — `type`/`components.renderer` — untouched). |
| `app/composables/useCroutonBlockCatalog.ts` | **Unified block catalog** (#716) — one read facade over BOTH registries (`croutonBlocks` TipTap content + `croutonLayoutBlocks` panes). `getBlock(id)` / `listBlocks(surface?)` answer from a single merged `id → CroutonBlockCore` map (pane wins an id collision). Pure `documentBlockToCore` / `layoutBlockToCore` / `buildBlockCatalog` exported for tests. So pages/panes/(later)flow ask one place. |

> **The layout *engine* now lives in `@fyit/crouton-layout`** (extraction epic #751): the editor/renderer components (`CroutonLayout*`), the compose/viability/edit utils, the `useCroutonLayout{Blocks,Edit,Store}` composables, the `croutonLayoutBlocks` defaults, and the `layout_configs` schema + API + `/admin/[team]/layout` page. Core keeps the **shared types** above (`layout.ts`, `layout-block.ts`, `block-core.ts`), the `useCroutonBlockCatalog` facade, **and the `sanitizeLayoutTree` gate** (`app/utils/layout-tree.ts`) — so feature packages (bookings/pages) depend on core, not on the layout layer. See `packages/crouton-layout/CLAUDE.md`.

> **`app/utils/layout-tree.ts` — `sanitizeLayoutTree`** (auto-imported): the pure shape gate that validates an untrusted `LayoutTree` (from a page's embedded `paneBlock`) before render, or returns `null`. It lives HERE (paired with the `layout.ts` types), not in crouton-layout, so `crouton-pages`' `PaneBlock` validates an embedded layout WITHOUT the app extending crouton-layout (#1618 — was in layout since #756; moved back when crouton-pages became a consumer). crouton-layout re-imports it from `@fyit/crouton-core/app/utils/layout-tree`. It keeps a leaf's `source` string and a tree's `sources` map (#3650), and a tree's `foldedOpen` when it is exactly `'page'` (#5015), and `exactBreakpoints` when exactly `true` and breakpoints survive (#5576).

> **Layout stores (#3650)** — `app/utils/layout-stores.ts` `collectLayoutStores(tree)` (pure, auto-imported; also `@fyit/crouton-core/app/utils/layout-stores`): every store copy a layout needs (leaf sources + `sources` keys across root, breakpoint roots and nested sub-layouts; outer options win; sorted). It reads leaf sources as written; pass `withDefaultSources(tree, blocks)` (crouton-layout) to include block defaults (#5206). `app/utils/layout-store-registry.ts` `defineCroutonLayoutStore({ id, setup, feeds, optionsSchema? })` — **call from a Nuxt plugin**; `optionsSchema` = group settings (same field shape as a block's `configSchema`), saved in `tree.sources[<source>].options`, edited in the layout editor's Group section (#5264); one registry per Nuxt app (so per server request), re-registering the same definition is silent, a different one under a taken id warns in dev. Read with `useCroutonLayoutStoreRegistry()` (`get`/`list`). A domain package registers stores with only a core dependency; the scope + binding live in crouton-layout.
| `app/components/BlockFrame.vue` | `<CroutonBlockFrame>` (#2414) — shared chrome for editor-block NodeViews: selected border, label row, edit/delete (shown on hover, on keyboard focus and while a menu is open; always on `pointer-coarse`), double-click opens panel. Props `node`, `getPos`, `selected`, `icon`, `label`, `tapToOpen` (default false); emits `delete`; slots default, `#actions`, `#meta`. The block keeps its own `<NodeViewWrapper>` (tiptap stays out of core) |
| `app/composables/useBlockEditRequest.ts` | `findEditorId` + `useBlockEditRequest(ref).openPanel(node, pos)` — dispatches the bubbling `block-edit-request`. Import explicitly in NodeViews (composables aren't auto-imported there) |
| `app/composables/useCroutonRedirects.ts` | Built-in redirects collection config, Zod schema, columns |
| `app/components/RedirectsList.vue` | `CroutonRedirectsList` — Admin list with path display and status badge. Layout defaults to `mobile-friendly` (cards below `lg`, table from `lg`, #4636). `hideHeader?` (default `false`) drops its `CroutonTableHeader` when the page draws its own `CroutonPageHeader` (#4836). |
| `app/components/RedirectsCard.vue` | `CroutonRedirectsCard` — the `croutonRedirects` card (picked up by name): one row `from → to` · status badge · active · edit/delete (#4636) |
| `app/components/TableHeader.vue` | `CroutonTableHeader` — list header (title, import/export, Create). Below `sm` the navbar hides; standalone lists get a compact title + "+" row (the `extraButtons` slot shows there too, before the "+", so a list's own buttons aren't lost on a phone, #4641); inside `CroutonCollectionViewer` (provides `CROUTON_VIEWER_HEADER_KEY`) TableHeader renders nothing — the viewer's `CroutonPageHeader` owns the title and buttons (#4749). Inside `CroutonTabsPanel` (provides `CROUTON_TABS_PANEL_KEY`) the navbar drops its ☰ so there's only one (#691, #4636), and, since the bar names the page, the `sm`+ navbar drops its `<h2>` title (buttons stay) and the phone row shows only "+", or isn't rendered without a create button (#4677) |
| `app/components/RedirectsForm.vue` | `CroutonRedirectsForm` — Create/edit form for redirects |
| `server/middleware/redirects.ts` | Server middleware — team-scoped: team from custom domain or `/<slug>` (looked up per request, no slug cache), falling back to `auth.teams.defaultTeamSlug` for single-team apps; only same-site targets |
| `server/utils/redirectCache.ts` | In-memory redirect cache with thundering herd protection |
| `server/database/schema/redirects.ts` | Drizzle schema for `crouton_redirects` table |
| `server/database/queries/redirects.ts` | CRUD queries + `getActiveCroutonRedirects()` for cache |
| `server/api/teams/[id]/crouton-redirects/` | Team-scoped CRUD API — `requireCan(event, 'site:manage')` (#4108; queries take `{ seesAll }`, not a role); input validated by `server/utils/redirectValidation.ts` (status 301/302/307/308, same-site `toPath`). Each create/update/delete records one Activité entry (`croutonRedirects`, with before/after) through `server/utils/redirectActivity.ts`; a 404 records nothing (#4831) |
| `server/utils/redirectActivity.ts` | `readRedirectBefore(teamId, id)` (team-scoped before-read, null on miss or error) + `recordRedirectActivity(...)` (calls the `crouton:activity` hook with `source: 'crouton-core'`; a hook failure is only logged, never fails the save) (#4831) |
| `server/crouton-hooks.d.ts` | Brings the root `crouton-hooks.d.ts` into consumers' Nitro type check (the root file is outside their `server/**/*` include) (#4916) |
| `types/redirects.ts` | `CroutonRedirect`, `CroutonRedirectFormData`, `NewCroutonRedirect` types |

## Architecture

```
useCrouton()            → Modal state (open/close/nesting)
useCollectionQuery()    → Data fetching (SSR-safe, cached)
useCollectionMutation() → CRUD operations (auto-refresh cache)
useCollectionExport()   → CSV/JSON export (client-side generation + download)
useCollectionImport()   → CSV/JSON import (parse, map columns, validate, batch POST)
useCollections()        → Config registry (componentMap, apiPath, references, display, publishable)
useDisplayConfig()      → Resolves display roles (title/subtitle/image/badge) from config + auto-inference
useCroutonShortcuts()   → Keyboard shortcuts (create, save, close, delete, search)
useTeamContext()        → Team ID/slug from route params (client-side)
```

## Seeding Contract (shared/seed/)

The home of composable, per-package demo seeding (epic #82). Pure TS (no Nuxt
runtime), exported at `@fyit/crouton-core/shared/seed`:

- `SeedProvider` (`{ id, dependsOn?, seed(ctx) }`) + `SeedContext` (`teamId`,
  `teamSlug`, `locale`, `upsert(table, byId, values)`, `now`, optional
  `createPageWithBlocks`). Each package ships a provider at `<pkg>/seed`.
- `buildUpsert(table, byId, values, options?)` → idempotent `INSERT … ON
  CONFLICT(byId) DO UPDATE SET …` SQL (identifiers double-quoted so `order` is
  safe; `createdAt` held immutable on update). `options.insertOnly: true` forces
  `ON CONFLICT DO NOTHING` — seed the row once, never overwrite it on a re-run;
  surfaced on `ctx.upsert(table, byId, values, { ifAbsent: true })` for demo rows
  a user may edit so a redeploy's re-seed doesn't clobber their changes (#1579).
  `seedId(...parts)` / `seedOrgId(slug)` derive stable ids so re-runs upsert
  instead of duplicating.
- `topoSort(providers)` + `collectSeedSql({ providers, teamSlug, teamId, locale,
  createPageWithBlocks })` order providers by `dependsOn` and return
  the combined SQL. The CLI `crouton-seed` command wraps this with discovery +
  `wrangler d1 execute` transport (see crouton-cli CLAUDE.md).
- `runSeedSql(execute, options)` (#797) — the **dev-only executor** for a
  *booted* app: same options as `collectSeedSql`, but runs each statement
  sequentially (dependency order) through the injected
  `execute: (statement: string) => Promise<unknown>` — typically
  `stmt => db.run(sql.raw(stmt))` with the app's live `useDB()`. Use it in a
  dev seed route when the app must see the rows (the CLI writes the
  wrangler-D1 store, but a booted app reads NuxtHub's `.data/db/sqlite.db` — a
  different database). The db call is injected because shared/seed stays
  dependency-free (crouton-core does not declare drizzle-orm). Throws in a
  production bundle (`import.meta.dev === false`). Reference consumer:
  `fixtures/with-sales/server/api/_seed.post.ts`.

Seeding generates SQL executed via `wrangler d1` (CLI path) or via the live
connection (`runSeedSql`), so it runs identically against local SQLite and
remote D1.

## Encryption Utility (server/utils/encryption.ts)

Reusable AES-256-GCM encryption for storing third-party secrets (API keys, tokens) at rest. Auto-imported by all layers via Nitro.

**Functions:**
- `encryptSecret(plaintext)` → `"base64iv:base64ciphertext"`
- `decryptSecret(encrypted)` → plaintext
- `maskSecret(value, prefixChars?, suffixChars?)` → `"sk-ant-...7xkQ"`
- `isEncryptedSecret(value)` → boolean

**Setup:** Set `NUXT_ENCRYPTION_KEY` env var (generate with `openssl rand -base64 32`).

**Usage pattern:**
```typescript
// On save (e.g., PATCH endpoint)
const encrypted = await encryptSecret(body.apiKey)
const hint = maskSecret(body.apiKey)
// Store both encrypted + hint in DB

// On use (e.g., making API calls)
const plaintext = await decryptSecret(row.apiKey)

// On read (GET endpoints)
// Return hint only, never the encrypted value
```

## Team Authentication

Team auth is provided by `@crouton/auth` (Better Auth with organization mode):

- **Client-side**: Use `useTeamContext()` composable for `teamId` and `teamSlug`
- **Server-side**: Use `@crouton/auth/server` utilities (e.g., `resolveTeamAndCheckMembership`)
- **Generated APIs**: Import from `@crouton/auth/server` (auto-generated by collection generator)

## Component Naming

All components auto-import with `Crouton` prefix:
- `Form.vue` → `<CroutonForm />`
- `Collection.vue` → `<CroutonCollection />`
- `Table.vue` → `<CroutonTable />`
- `PageHeader.vue` → `<CroutonPageHeader />` — the one page bar for admin pages

## Collection Config Pattern

```typescript
// app.config.ts
export default defineAppConfig({
  croutonCollections: {
    products: {
      layer: 'shop',
      kind: 'data',           // 'data' (default) | 'content' | 'media' — controls sidebar grouping
      adminNav: { topLevel: true }, // own entry in the app area (next to Pages/Media) in the sidebar + Manage site, instead of its kind group
      apiPath: '/api/teams/{teamId}/products',
      container: 'slideover', // 'slideover' | 'modal' | 'dialog' | 'inline'
      history: false,          // hide the History button in the edit form (default: shown when crouton-events is installed)
      references: { categoryId: 'categories' }, // Auto-refresh on mutation
      dependentFieldComponents: { slots: 'SlotPicker' },
      display: { title: 'name', subtitle: 'category', image: 'coverImage', badge: 'status' },
      publishable: true, // Auto-registers as page type in crouton-pages
      // Optional: describe the derived page type shown in the pages editor's
      // page-type picker (name/description are i18n keys; icon falls back to
      // adminNav.icon, then a generic file icon). See crouton-pages CLAUDE.md.
      pageType: { description: 'shop.products.pageType.description', icon: 'i-lucide-shirt' }
    }
  }
})
```

## API Patterns

- **Team-scoped**: `/api/teams/[id]/{collection}/*`
- **Super admin**: `/api/super-admin/{collection}/*`
- **Fetch strategies**: `?ids=` (query) or `/{id}` (RESTful)

## Cache Keys

```
collection:{name}:{teamId|super-admin}:{queryJSON}     # List queries
collection-item:{name}:{teamId|super-admin}:{id}   # Single items (reactive getter key: changing id or team changes the key)
```

Both are built only by `useCollectionCacheKeys(collection)` (`itemKey`, `listKey`, `refreshLists`, `refreshItems`); never build a key by hand (a test fails if another file does).

The list key is a reactive `computed`, so changing a query on one instance changes
that instance's key (two lists with different filters never share data).

Mutations, reorders, imports and Table page changes refresh only the current team's list keys of the collection (`collection:{name}:{team}:` prefix) and the exact item keys `collection-item:{name}:{team}:{id}`. Another team's slots are never refreshed.

## Server Pagination

`useCollectionQuery` has opt-in server pagination that pairs with the generated
paginated GET endpoint (`?page=&pageSize=` → `{ items, total, page, pageSize }`).

```ts
const { items, page, pageSize, total, pageCount, paginationData, setPage }
  = await useCollectionQuery('salesPrintqueues', {
    query: computed(() => ({ eventId })),   // FK filters still apply
    pagination: { pageSize: 10 }             // or `true` for the default 10
  })
```

- `page`/`pageSize` are writable refs folded into the request query (changing `pageSize`
  resets to page 1). They become part of the cache key, so the key changes with the page and each page caches separately.
- `total` prefers the server's `{ total }`, falling back to array length (so it also works
  against a non-paginated endpoint). `pageCount = ceil(total / pageSize)`.
- `paginationData` is shaped for `<CroutonCollection :pagination-data>` and is `null` when
  pagination is off. Helpers: `setPage` (clamped), `nextPage`, `prevPage`.

Wire it into any layout (`table`, `list`, `grid`) — `Collection.vue` renders
`CroutonTablePagination` and emits `update:page` / `update:pageCount`:

```vue
<CroutonCollection
  layout="list" collection="salesPrintqueues" :rows="items"
  server-pagination :pagination-data="paginationData"
  @update:page="page = $event" @update:page-count="pageSize = $event" />
```

Note: `CroutonTablePagination`'s `page-count` prop is the **page size** (rows per page),
not the number of pages.

## Hooks

```typescript
// Listen for mutations — removed when the component/scope ends
useMutationListener(({ operation, collection, itemId, data }) => {
  // operation: 'create' | 'update' | 'delete' | 'move' | 'reorder'
})
```

App-lifetime listeners in plugins keep `nuxtApp.hook('crouton:mutation', …)` on purpose.

`update` events carry `beforeData` (the item as it was) **only when `@fyit/crouton-events` is
installed** (`useCroutonApps().hasApp('events')`): fetching it costs a GET before every PATCH,
and crouton-events is the one listener that reads it (#2289).

## Keyboard Shortcuts

Power-user keyboard shortcuts via `useCroutonShortcuts()`:

| Action | Mac | Windows | Context |
|--------|-----|---------|---------|
| Create | `⌘N` | `Ctrl+N` | When no form open |
| Save | `⌘S` | `Ctrl+S` | When form open |
| Close | `Esc` | `Esc` | Closes form/modal |
| Delete | `⌘⌫` | `Ctrl+Backspace` | With selection |
| Search | `⌘K` or `/` | `Ctrl+K` or `/` | Focus search |

```typescript
// Basic usage
const searchRef = ref<HTMLInputElement | null>(null)
const selected = ref<string[]>([])

const { formatShortcut } = useCroutonShortcuts({
  collection: 'posts',
  selected,
  searchRef,
  handlers: {
    onSave: () => formRef.value?.submit(),
    onDelete: (ids) => confirmDelete(ids),
  }
})

// Display shortcut hints
<UButton>New <CroutonShortcutHint :shortcut="formatShortcut('create')" subtle /></UButton>
```

## Built-in Redirects Collection

Core includes a built-in `croutonRedirects` collection for managing URL redirects from the admin panel. Auto-registered via `app/app.config.ts`.

**Fields:** `fromPath`, `toPath`, `statusCode` (301/302), `isActive` (boolean)

**Server middleware** (`server/middleware/redirects.ts`) runs on every request, skips `/api/`, `/admin/`, `/_nuxt/`, `/auth/` paths, and performs exact path matching against cached active redirects.

**Cache** (`server/utils/redirectCache.ts`) loads all active redirects into memory on first request. Invalidated automatically on create/update/delete via the API.

**App setup:** The redirects schema is auto-discovered by NuxtHub via `server/db/schema.ts` in the crouton-core layer — no manual schema export needed. Apps just need to run `db:generate` and `db:migrate` to create the table.

## Common Tasks

### Add a stub for an optional package's component

When a core component optionally uses a component from an addon package (e.g. `crouton-assets`, `crouton-maps`):

1. Create `app/components/stubs/{ComponentName}.vue` — no-op, accepts same props/emits
2. No nuxt.config.ts change needed — the stubs dir is already registered with `priority: -1`
3. The addon package's real component (registered at default priority 0+) automatically overrides it
4. For conditional rendering with a fallback, detect via `useCroutonApps().hasApp('packageId')`
   - The addon package must register itself in `croutonApps` in its `app/app.config.ts`

```vue
<!-- stubs/CroutonFooPicker.vue -->
<script setup lang="ts">
defineProps<{ modelValue?: string }>()
defineEmits<{ 'update:modelValue': [string] }>()
</script>
<template><!-- stub: overridden by @fyit/crouton-foo --></template>
```

```typescript
// Consumer component
const { hasApp } = useCroutonApps()
const hasFoo = hasApp('foo')  // true when crouton-foo is installed
```

**Never use** `resolveComponent()` or `vueApp._context.components` for optional detection.

### Add routes to an existing app's sidebar section

Use `parentApp` to group your layer's routes under an existing app:

```typescript
// layers/my-feature/app/app.config.ts
export default defineAppConfig({
  croutonApps: {
    myFeature: {
      id: 'myFeature',
      parentApp: 'triage',  // Groups under Triage sidebar section
      name: 'My Feature',
      icon: 'i-lucide-star',
      adminRoutes: [
        { path: '/my-feature', label: 'My Feature', icon: 'i-lucide-star' }
      ],
      dashboardRoutes: [],
      settingsRoutes: [],
    }
  }
})
```

This avoids defu array merge conflicts — each layer has its own unique key.
Routes from child apps are automatically included in the parent's sidebar group.

### Add a new composable
1. Create file in `app/composables/use{Name}.ts`
2. Export function with `use` prefix
3. Auto-imported globally

### Add a new component
1. Create file in `app/components/{Name}.vue`
2. Auto-imports as `Crouton{Name}`

### Modify team-auth logic
1. Team auth is now in `@crouton/auth` package
2. Client-side: `useTeamContext()` in this package (gets teamId/teamSlug from route)
3. Server-side: Import from `@crouton/auth/server` (e.g., `resolveTeamAndCheckMembership`)
4. See `packages/crouton-auth/CLAUDE.md` for server utilities

### Add collection config option
1. Edit types in `app/composables/useCollections.ts`
2. Handle new option in relevant composables
3. Update type exports

## Dependencies

- **Auto-includes**: `@nuxthub/core`, `@nuxt/ui`, `@fyit/crouton-i18n`, `@fyit/crouton-auth`, `@fyit/crouton-admin`
- **Runtime deps**: `@libsql/client` (required for SQLite - pnpm doesn't hoist from layers)
- **Icon sets**: `@iconify-json/lucide` — installed sets are bundled by Nuxt UI, so icons render on the server render and offline (no iconify API calls). Declared here so apps don't rely on another workspace's deps being hoisted (#2240)
- **Required by**: App packages (e.g., `crouton-bookings`)
- **Peer deps**: `nuxt ^4.0.0`

## NuxtHub Configuration

The core package includes `@nuxthub/core` with sensible defaults:

```typescript
// Minimum hub config in apps — blob: true comes from crouton-core layer
hub: {
  db: 'sqlite'  // Uses D1 on Cloudflare, local SQLite in dev
}
```

**NuxtHub 0.10+ blob API** (multi-vendor rewrite — `hubBlob()` was removed):
```typescript
// In server routes, blob and ensureBlob are auto-imported from hub:blob
await blob.put(pathname, file, { addRandomSuffix: true })
await blob.serve(event, pathname)
await blob.delete(pathname)
ensureBlob(file, { maxSize: '10MB', types: ['image/png'] })
```

**Override in your app** to use different providers:

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ['@fyit/crouton-core'],

  hub: {
    db: 'postgresql',  // Use PostgreSQL instead
    kv: true,
    blob: true
  }
})
```

**Deployment**: NuxtHub is multi-vendor - deploy to Cloudflare Workers, Vercel, or any supported provider. See [NuxtHub docs](https://hub.nuxt.com/docs/getting-started/deploy) for deployment options.

## Type Definitions

```typescript
// Key types from app/types/table.ts
type ContainerType = 'slideover' | 'modal' | 'dialog' | 'inline'
type LayoutType = 'table' | 'list' | 'grid' | 'cards' | 'tree' | 'kanban' | 'workspace' // 'cards' = grid + spacious
type GridSize = 'compact' | 'comfortable' | 'spacious'
type CroutonItemAction = (action: 'create' | 'update' | 'delete' | 'view', ids?: string[], initialData?: any) => void
interface PaginationData { currentPage, pageSize, totalItems, sortBy, sortDirection }
interface HierarchyConfig { enabled, parentField?, orderField?, pathField? }
```

### Inline Container Mode

When `container: 'inline'` is set in collection config, `CollectionViewer` renders a split-view:
any layout on the left (shrinks to 40%) + `WorkspaceEditor` on the right.

`CollectionViewer` provides `CROUTON_ITEM_ACTION_KEY` via Vue's provide/inject — through the shared
`useCollectionSelection` (#2598), the same selection crouton-layout's List/Form blocks use; in inline
mode its editor panel registers as the on-screen editor.
All child components (Table, DefaultCard, RedirectsCard, KanbanColumn, Detail, ItemCardMini, TableHeader)
inject this handler instead of calling `crouton.open()` directly. This allows the container type
to be changed without modifying any layout component.

It also provides `CROUTON_VIEWER_EMPTY_KEY` (`{ collection, text }` from its `emptyText` prop); `CroutonCollection`
uses the text only when the collection matches (#5310).

Components fall back to `crouton.open()` when used outside CollectionViewer (no inject available).
Delete actions always use modal overlay regardless of container type.

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
pnpm build          # Verify build works
```
