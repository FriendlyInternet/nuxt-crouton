# Loading states audit — 16 Dec 2026 (#5303)

Owner rule: **while data is loading, every screen and block shows a loading state, never its empty state.**
This report lists every place the #5303 searches find in `packages/*/app` and `apps/velo/app`, and what each one shows while its data is still on its way. No code was changed.

## Summary

**39 files checked**: the 37 files the two searches find (14 from search 1, 23 more `.vue` files that use a key search 2 finds), plus `PanelFilters.vue` (which the searches miss) and `CollectionViewer.vue` (the parent of two bookings pages). **9 files show the empty state while loading, from 5 causes**, 29 are ✅, and 1 (`Layout/Locations.vue`) is in the bookings Calendar block (covered by #5256, not graded).

| Package | Files | Problem files (causes) | ✅ | Not graded |
|---|---|---|---|---|
| crouton-core | 9 | 5 (1 cause: `Collection.vue` has no loading prop, so `Tree.vue`, `TreeView.vue`, `Kanban.vue`, `KanbanColumn.vue` under it show empty too) | 4 | — |
| crouton-auth | 1 | 1 (`Team/Invitations.vue`) | — | — |
| crouton-admin | 1 | 1 (`TeamRolesSettings.vue`) | — | — |
| crouton-bookings | 4 | 1 (`PanelFilters.vue`) | 2 | 1 (`Layout/Locations.vue`; 6 more Calendar parts listed at the end) |
| crouton-sales | 9 | 1 (`EventWorkspace/ClientsPanel.vue`) | 8 | — |
| crouton-events | 3 | — | 3 | — |
| crouton-pages | 7 | — | 7 | — |
| crouton-layout | 2 | — | 2 | — |
| crouton-flow | 1 | — | 1 | — |
| crouton-assets | 1 | — | 1 | — |
| velo | 1 | — | 1 | — |

**Two patterns cause every problem:**
1. **Data loads in `onMounted` with a `loading` flag that starts `false`** (`Invitations.vue`, `TeamRolesSettings.vue`, `ClientsPanel.vue`). The server page and the first browser paint show the empty text, then the loading state, then the data. Fix: start the flag at `true` (or track "loaded once"). Size S each.
2. **The component has the flag nearby but does not check it before the empty branch** (`PanelFilters.vue` in `Panel.vue`; core `Collection.vue`, which has **no `loading` prop at all** even though `pages/List.vue`, `layout/LayoutCollectionData.vue` and `core/RedirectsList.vue` already pass `:loading="pending"` to it, and Vue drops it silently).

**Proposed order of fix tickets (smallest blast radius first):**
1. velo — nothing to fix (`assistants.vue` is already correct and is the pattern to copy).
2. sales — `ClientsPanel.vue` (S).
3. auth + admin — `Team/Invitations.vue`, `TeamRolesSettings.vue` (S each; one ticket).
4. bookings — `PanelFilters.vue` / `Panel.vue` (S), after #5256 lands so it does not clash with PR #5276.
5. core last, because every app inherits it — `Collection.vue`: add a `loading` prop, show `CroutonCollectionSkeleton` instead of « No items yet » in the list/cards/tree/kanban branches, pass it to `CroutonTree`/`CroutonKanban` (M). The callers that already pass `:loading="pending"` start working without changes.

**Slow-network check (step 4):** velo booted locally (`pnpm preview velo`, team `test1`) and was driven by Playwright with every `/api/**` request delayed 3 s (`page.route('**/api/**', r => setTimeout(() => r.continue(), 3000))`). Shots were taken 0.8 s and 1.8 s after each navigation, and again once loading had finished:

- `/admin/test1` (home), `/admin/test1/bookings`, `/admin/test1/bookings/locations`, `/admin/test1/assistants`: **no empty state at any point.** The bookings overview and the locations list were already filled at 0.8 s, so this route never sees an empty list on a full page load.
- `/admin/test1/team/invitations` (« Aucune invitation en attente ») and `/admin/test1/team/roles` (« Pas encore de rôle d'équipe. »): the empty text shows at 0.8 s, **but it is still there after loading**, because the seed has no invitations and no custom roles. So this pass cannot show the flash. Those two rows are graded from the code: the flag starts `false` and the fetch begins in `onMounted`.

So no screenshot shows an empty state *caused by loading*, and none were published (`publish-review-captures.mjs` was not run, so nobody is sent a misleading picture). To see the two auth/admin flashes, seed one invitation or one custom role and reload with throttling.

## crouton-core

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-core/app/components/Collection.vue:108` (list), `:183` (cards) | every generated collection list in list/cards layout | **empty state** « No items yet » whenever `rows` is `[]`. First load inside `CroutonCollectionViewer` is covered by its `<Suspense>` skeleton. A re-fetch that empties `rows`, and any parent that does not await its query, show « No items yet » | **none — needs a prop.** Parents have `pending` from `useCollectionQuery`; `pages/List.vue:26`, `layout/LayoutCollectionData.vue:102`, `core/RedirectsList.vue:7` already pass `:loading`, which is dropped | no (awaited `useFetch`) | M |
| `packages/crouton-core/app/components/Tree.vue:39` | tree layout of a collection | Has a `loading` prop (`v-if="loading"` → spinner, `v-else-if="!loading"` → « No items yet »), **but `Collection.vue:206` never passes it**, so it shows the empty state | `loading` prop exists; needs `Collection.vue` to pass it | no | S (with Collection) |
| `packages/crouton-core/app/components/TreeView.vue:185` | tree list used by Tree, WorkspaceSidebar and the pages sidebar | **empty state** « No items yet » if mounted with `[]`. Its parents decide: WorkspaceSidebar ✅ and pages Sidebar ✅ show skeletons first, Tree does not (row above) | none (parent-owned) | — | — (fixed via Tree/Collection) |
| `packages/crouton-core/app/components/Kanban.vue:185` | kanban layout of a collection | **empty state** « No items to display » when `rows` is `[]` | none — `rows` comes from `Collection.vue:254`, which has no flag | no | S (with Collection) |
| `packages/crouton-core/app/components/KanbanColumn.vue:266` | kanban column | « Drop items here » box when a column is empty (and not read-only) | none (items from Kanban) | — | — (fixed via Kanban) |
| `packages/crouton-core/app/components/WorkspaceSidebar.vue:159` | workspace sidebar list | ✅ `USkeleton` × 3 while `pending`, then « No items yet » | `pending` prop from `Workspace.vue:50` (`useCollectionQuery`) | no | — |
| `packages/crouton-core/app/components/FormRepeater.vue:153` | repeater field in a form | ✅ no async data — the list is the field's own value | n/a | — | — |
| `packages/crouton-core/app/components/FormReferenceSelect.vue:65` | reference select dropdown | ✅ the `#empty` slot only shows when the menu is open; the select shows its spinner from `:loading="pending"` (L20) | `pending` from `useCollectionQuery` | no | — |
| `packages/crouton-core/app/components/CollectionViewer.vue:90` (not a search hit — parent of the bookings pages below) | collection admin page | ✅ `<Suspense>` + `CroutonCollectionSkeleton` until the generated list's awaited query resolves | Suspense | no | — |

## crouton-auth

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-auth/app/components/Team/Invitations.vue:311` | team invitations list (`/admin/[team]/team/invitations`) | **empty state** « No pending invitations » on the server page and the first paint: `isLoading` starts `false` (L68) and the fetch starts in `onMounted` (L92), so `UTable :loading` is false until then | `isLoading` ref (start it at `true`) | client-only (onMounted) | S |

## crouton-admin

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-admin/app/components/TeamRolesSettings.vue:311` | team roles screen | **empty state** « No team roles yet. » on the server page and the first paint: `useTeamRoles().loading` starts `false` (`crouton-auth/app/composables/useTeamRoles.ts:96`), `refresh()` runs in `onMounted` (L47) | `loading` from `useTeamRoles` (start `true`, or add a "loaded once" flag) | client-only (onMounted) | S |

## crouton-bookings

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-bookings/app/pages/admin/[team]/bookings/locations.vue:18` | Lieux admin page | ✅ `CroutonCollectionViewer` shows the Suspense skeleton (seen on velo: filled at 0.8 s). Side note: its `:empty-text` is not a prop of `CollectionViewer`, so `bookings.locations.empty` is never shown — the core « No items yet » is | Suspense | no | — |
| `packages/crouton-bookings/app/pages/admin/[team]/bookings/settings.vue:18` | Paramètres admin page | ✅ same as above (same unused `:empty-text`) | Suspense | no | — |
| `packages/crouton-bookings/app/components/PanelFilters.vue:49` (outside the searches, see below) | bookings Panel — admin « no locations yet » prompt | **empty state** « Aucun lieu pour le moment » for admins while `resolvedLocations` is still `[]`. `Panel.vue:283` checks only `resolvedLocations.length === 0 && effectiveIsAdmin` | `resolvedLoading` in `Panel.vue:92` (from the bookings data, `server: false` → idle counts as loading per `useBookingsList.ts:101`) | **yes** | S |

`packages/crouton-bookings/app/components/Layout/Locations.vue:53` — part of the Calendar block, see the last section.

## crouton-sales

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-sales/app/components/EventWorkspace/ClientsPanel.vue:178` | workspace clients panel | **empty state** « No active clients with orders yet » for the first paint: `pending` starts `false` (L42), loading starts in `onMounted` (L86) | `pending` ref (start it at `true`) | client-only (onMounted) | S |
| `packages/crouton-sales/app/components/Sync/DeviceList.vue:55` | linked tills list | ✅ on first load — `devices` comes from `Sync/Devices.vue:19`, an awaited server `useFetch`, so it is there before the first paint. No pending prop; a refresh keeps the old list | `status` in `Devices.vue` (not passed) | no | — |
| `packages/crouton-sales/app/components/EventWorkspace/OrderItems.vue:195` | expanded order — items tab | ✅ `v-if="pending"` loading text (L161) wraps the tabs, so « No items in this order » only shows after loading | `pending` from `useCollectionQuery` | no | — |
| `packages/crouton-sales/app/components/EventWorkspace/OrdersTab.vue:734` | event orders list | ✅ `ordersPending && orderRows.length === 0` → loading text (L578) before « No orders » | `ordersPending` | no | — |
| `packages/crouton-sales/app/components/EventWorkspace/SettingsListCard.vue:150` | settings list cards (printers, …) | ✅ `v-if="pending"` → loading text before the empty label | `pending` prop (`SettingsTab.vue:658` passes `printersPending`) | no | — |
| `packages/crouton-sales/app/components/EventWorkspace/PrintersTab.vue:167` | print queue | ✅ `printersPending` / `printJobsPending` loading text before « No print jobs yet » | `pending` from `useCollectionQuery` | no | — |
| `packages/crouton-sales/app/components/Client/Cart.vue:11` | till cart | ✅ no async data — the cart is local state | n/a | — | — |
| `packages/crouton-sales/app/components/Client/OrderInterface.vue:457` | till checkout button | ✅ no async data — label for an empty local cart | n/a | — | — |
| `packages/crouton-sales/app/components/Client/OrderHistory.vue:236` | till order history | ✅ `pending` starts `true` (L52) → loading text (L146) before « You haven't placed any orders yet » | `pending` ref | client-only | — |

## crouton-events

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-events/app/components/CroutonActivityTimeline.vue:75` | activity timeline | ✅ `USkeleton` rows while `loading && !events.length`, then `UEmpty` | `loading` prop (passed by `CroutonActivityLog.vue:143` and ItemHistory) | — | — |
| `packages/crouton-events/app/components/CroutonActivityItemHistory.vue:67` | one item's history | ✅ passes `:loading="pending"` from `useCroutonEvents` to the timeline | `pending` | no | — |
| `packages/crouton-events/app/components/CroutonEventChangesTable.vue:57` | before/after table of one event | ✅ no async data — the event is already loaded | n/a | — | — |

## crouton-pages

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-pages/app/components/Blocks/Views/CardGridBlockView.vue:59` | card grid block (editor view) | ✅ no async data — shows what the editor typed | n/a | — | — |
| `packages/crouton-pages/app/components/Blocks/Views/FaqBlockView.vue:52` | FAQ block (editor view) | ✅ no async data | n/a | — | — |
| `packages/crouton-pages/app/components/Blocks/Views/StatsBlockView.vue:51` | stats block (editor view) | ✅ no async data | n/a | — | — |
| `packages/crouton-pages/app/pages/admin/[team]/workspace.vue:98` | pages workspace — « Select a page » | ✅ "nothing selected", not a data state | n/a | — | — |
| `packages/crouton-pages/app/components/Workspace/EmptyState.vue:23` | « Select a page » panel | ✅ same as above | n/a | — | — |
| `packages/crouton-pages/app/components/Workspace/Sidebar.vue:451` | pages sidebar | ✅ `USkeleton` × 3 while `pending`, then « No pages match » / « No pages yet » | `pending` from `useCollectionQuery` | no | — |
| `packages/crouton-pages/app/components/CollectionBinderRenderer.vue:276` | public collection page | ✅ `isLoading` (L235, `status === 'pending'`) → spinner before « No items found in this collection. » (L336) | `status` | no (server fetch, so no `idle` gap) | — |

## crouton-layout

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-layout/app/components/Layout.vue:206`, `:268` | layout editor/renderer | ✅ `blocksList` is a static registry (no fetch). « Empty layout » shows when the tree is `null`; the page that loads the tree (`crouton-layout/app/pages/admin/[team]/layout.vue:21`) starts `loading = ref(true)` with an overlay | parent's `loading` | — | — |
| `packages/crouton-layout/app/components/LayoutComposeCanvas.vue:296` | compose canvas | ✅ no async data — pieces are the v-model | n/a | — | — |

## crouton-flow

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-flow/app/components/Workspace/Sidebar.vue:109` | flows sidebar | ✅ `USkeleton` × 3 while `pending`, then « No flows yet » | `pending` from `useFetch` | no | — |

## crouton-assets

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `packages/crouton-assets/app/components/PickerLibrary.vue:78` | asset picker library | ✅ `v-if="pending"` before « No assets yet » | `pending` prop from `Picker.vue:61` (`useFetch`) | no | — |

## velo

| file:line | screen/block | shows while loading | flag available | server: false? | fix size |
|---|---|---|---|---|---|
| `apps/velo/app/pages/admin/[team]/assistants.vue:124` | AI assistants (connected apps) | ✅ `loading = status === 'pending' \|\| status === 'idle'` (L49) → `USkeleton` (L124) → empty state (L126). Seen on velo with a 3 s delay: no empty state. This is the pattern the skill now points to | `status` | **yes** (idle counted as loading) | — |

## Keys with no screen

Search 2 also matched these keys, but no screen uses them as an empty state:
- `bookings.cart.empty` — no `.vue` user.
- `pages.emptyDescription` — no `.vue` user.
- `export.noData` — only used in `packages/crouton-core/app/composables/useCollectionExport.ts` (a console warning, not a screen).
- `bookings.blocks…emptyMessage` group — a block-editor field label, not an empty state.

## Outside the searches

The owner's example « Aucun lieu pour le moment » is key `bookings.panel.noLocations`. Search 2's pattern only matches keys that *start* with `empty|noItems|noResults|none|noData`, so it misses `no<Thing>` keys like this one. Its users are `Layout/Locations.vue` (already found by search 1, Calendar block) and `packages/crouton-bookings/app/components/PanelFilters.vue:53` (graded in the bookings table above). A future sweep should also search `"no[A-Z][A-Za-z]*"` keys.

## Bookings Calendar block — covered by #5256

Not graded here: a loading state was asked for on 16 Dec in #5256, and open PR #5276 changes these parts:
- `packages/crouton-bookings/app/components/Layout/Locations.vue` (« Aucun lieu pour le moment » at L53, `locations` is a prop with no pending flag)
- `packages/crouton-bookings/app/components/Layout/List.vue`
- `packages/crouton-bookings/app/components/Layout/Filters.vue`
- `packages/crouton-bookings/app/components/Layout/Map.vue`
- `packages/crouton-bookings/app/components/Layout/CalendarOnly.vue`
- `packages/crouton-bookings/app/components/LayoutCalendar.vue`
- `packages/crouton-bookings/app/components/Calendar.vue`
