# CLAUDE.md - @fyit/crouton-bookings

## Package Purpose

Booking system layer for Nuxt applications: bookings for locations with or without time slots, each offering team products (`@fyit/crouton-catalog`) with a stock. Works as a Nuxt layer that integrates with `@fyit/crouton-core` (which bundles `@fyit/crouton-auth`).

## Key Files

| File | Purpose |
|------|---------|
| `nuxt.config.ts` | Layer configuration, component registration, i18n setup |
| `app/composables/useBookingsStore.ts` | **One bookings screen's shared state (#2561)** — filters, the one selected day (`selectDay` from the calendar; `selectDate` for a booking's date / `goToToday` also shows its period), `shownDate` (the calendar's week/month; `showPeriod` when the list scrolls), `scrollTarget` (a fresh Date per request, so the same day scrolls again), hovered booking, `calendarView` (week/month), and the "new booking" date (`startCreate` refuses read-only / no locations / closed / fully booked and says which; `finishCreate(reload)` closes, reloads, then scrolls). Holds no data: handed the page's `bookings`, `calendarBookings` (whole team, decides "full" via `utils/day-availability`), `locations`, `readOnly`. Pure `createBookingsStore` (tested in `test/bookings-store.test.ts`) + `provideBookingsStore` / `useBookingsStore` (inject). The Panel provides one (or takes the page's via its `store` prop — `provideBookingsStore(src, existing?)` — so inline + full-screen Panels on the admin page share it); the list, filters, locations and calendar-only blocks read it through the `bookings` layout store (`utils/bookings-layout-store.ts`, registered by `plugins/layout-stores.ts`, #3651, #3652) |
| `app/utils/upcoming-bookings.ts` | `upcomingBookings(bookings, now, limit = 3)` → `{ rows, total }` for the Bookings list widget (#6112): upcoming = calendar day (local, `toDateKey`) today or later; rows earliest first, same-day order kept; filters nothing else. Tests: `test/upcoming-bookings.test.ts` |
| `app/utils/bookings-layout-store.ts` | **The `bookings` layout store (#3651)** — `bookingsLayoutStore`, registered with `defineCroutonLayoutStore` by `app/plugins/layout-stores.ts`. One copy per source a layout names: `setup` calls `useBookingsList({ scope })` once (scope = the source's `options.scope`, e.g. `bookings#mine` with `{ scope: 'personal' }`; declared as a group setting: `optionsSchema` `scope` (team / my bookings, default team), shown in the layout editor's Group section, #5264 — `bookings-list` declares no `source` on purpose; it gets its group from the editor when added, or from the page tools through `joinsStore: 'bookings'` (it and `bookings-chart`, #6011; pinned against `feeds` in the store test)), injects `bookings-preview-mode` for `readOnly` like Panel, and wraps `createBookingsStore`; adds `newBooking` (startCreate + Panel's warnings), location add/edit, and Panel's `lastBookingCreatedAt` watch. `feeds` map it to the `bookings-list` / `bookings-filters` (Options) / `bookings-locations` / `bookings-map` / `bookings-calendar-only` / `bookings-create` / `bookings-chart` / `bookings-calendar` blocks (the chart gets `filters` + `scope`, #2604; the New booking card also gets `bookings`/`locations`/`filters` for its picker slot grid, #4948; `bookings-calendar` gets `parts` — the five part feeds' props on the same copy, keyed by block id — and its `part(blockId, event, ...args)` event routes to that part's feed, #5256); exposes `readOnly`, `listReaders`, `createReaders`, `createOrigin`, `showMap` (« Carte »: Options writes it, Map reads it, #5256) and `optionsReaders` (mounted Options blocks). One new-booking form per copy (#2562): the form shows where it was opened: the list's "+ New booking" in the list, the New booking block in the card (`formPlace`, #4879); a calendar `create` tap: the card if mounted, else the list, else a pop-up from the tapped calendar (`createPopupFor`). Tested in `test/bookings-layout-store.test.ts` |
| `app/composables/useBookingAvailability.ts` | Fetch availability (per-date bookings per product), slots (`hasSlots`), schedule rules |
| `app/composables/useBookingCart.ts` | Shopping cart for bookings — counts per product, cart-aware (`productLeft`); items carry `productId` + `quantity` (#4110); also loads the team's products (`teamProducts`, not awaited, #4314) |
| `app/composables/useBookingsSettings.ts` | Team booking settings |
| `app/composables/useBookingEmail.ts` | Email functionality (opt-in) |
| `app/composables/useBookingEmailVariables.ts` | Email template variables + demo data for previews |
| `app/pages/admin/[team]/bookings/*.vue` | Bookings admin section (Overzicht, Locaties, Instellingen, E-mailsjablonen, E-mail logs) under `bookings.vue`'s `CroutonTabsPanel`; each page sets `pageHeader: true` and has one bar (its own `CroutonPageHeader`, or the `CroutonCollectionViewer`'s on Locaties/Instellingen) (#5003) |
| `app/types/booking.ts` | TypeScript type definitions |
| `server/api/crouton-bookings/` | API endpoints |
| `server/utils/booking-emails.ts` | Email utilities |
| `server/utils/email-service.ts` | Sends + logs booking emails. Reads `bookings_emailtemplates`/`bookings_emaillogs` from this package (not the app's `~~/server/db/schema`); a booking email is never sent without a log row, and a missing table is a `[booking-email]` console error; subject/body fall back customer language → app default language (`requiredLocale`) → main field → any other translation, and a template that still renders an empty subject or body is not sent: one `failed` log row per recipient with "Template has no subject or body in any language" (#4244); a send held back by the team's Send emails switch (`bookings_settings.sendEmails`, `isTeamBookingEmailOn`) writes one `skipped` row per recipient and returns `skipped: true` (#3929). Tests: `test/booking-emails.test.ts`, `test/email-service.test.ts` |
| `collections/<name>/` | **The 5 bookings collections, owned end to end (#2278)** — `bookings`, `locations`, `settings`, `emailtemplates`, `emaillogs`: `server/database/{schema,queries}.ts`, `server/api/teams/[id]/bookings-<plural>/*`, `types.ts`, `app/composables/useBookings<Plural>.ts`, `app/components/List.vue` (+ `_Form.vue`, repeater inputs). Each is a Nuxt layer extended by `nuxt.config.ts`; `app/app.config.ts` registers them under `croutonCollections`. Table names, API paths and registry keys are byte-identical to what apps used to generate. Moved verbatim from velo's generated layer, hand edits included. Create/edit routes validate the body with hand-added zod schemas (#3377; unknown keys stripped, wrong types 400) — `scripts/check-collection-body-validation.mjs` catches drift. POST/PATCH of `bookings`, `emailtemplates`, `emaillogs` call `assertBookings<X>References` (queries.ts → crouton-core `assertRefsInTeam`) so a reference to another team's record is a 400 (#3378). The `locations` and `emailtemplates` forms require the app's default language, not always English (#4236): `_Form.vue` passes `useI18n()` into the composable's default export, which builds `bookingsLocationSchemaFor(locale)` / `bookingsEmailtemplateSchemaFor(locale)` (rule from `@fyit/crouton-catalog/required-locale`; the old `…Schema` exports are the `en` ones), and as that translation is edited `app/utils/applyDefaultLocaleLocationFields.ts` / `applyDefaultLocaleEmailtemplateFields.ts` copy that language's `title`/`content` and `name`/`subject`/`body` into the main columns. In the location form only the default language's title is required: one error on `translations.<locale>.title`, shown on the Contenu tab (`utils/locationFormTabs.ts`); tabs are Lieu · Réservations · Contenu · Paramètres (#5080). Apps must **not** generate these: the CLI refuses (`ownsCollections: true` in the manifest). Importable: `@fyit/crouton-bookings/collections/<name>/types` and `…/server/database/{schema,queries}` |
| Route access (#3135) | **Writes to `locations`, `settings`, `emailtemplates`, all `emaillogs` routes, `admin-bookings` and the five `charts/*` reads (team-wide statistics, #4565) need `requireCan(event, 'bookings:manage')` — with `mine=true` they count only the caller's own bookings and need only membership, like `customer-bookings`; they also take the list's `locations` / `statuses` / `showCancelled` filters plus a `from`/`to` period (whole days in the bookings timezone, malformed ignored; #2604, #3949, `server/utils/chart-filters.ts`); `charts/filter-options?key=location|status` gives the page chart filter bar its choices (status labels from settings, built-in fr/nl/en names as fallback), same access; `bookings-bookings` POST needs `bookings:create` (#4108; owner/admin by default).** Members: `bookings-bookings` list returns only their own rows unless they have `bookings:manage` (no user emails); `bookings/[id]` PATCH and `resend-email` are owner-or-`bookings:manage` (403 otherwise). Update/delete queries take `{ seesAll }` (the route asks `can()`), never a role. The customer calendar reads `calendar-bookings` (member-safe: id/location/date/slot/quantity/status only). Template `fromEmail` must be on the domain of `runtimeConfig.email.from` (`server/utils/sender-domain.ts`). Tests: `test/booking-authz.test.ts`, `test/booking-charts.test.ts`, `test/chart-filters.test.ts`, `test/chart-filter-options.test.ts` |
| `server/utils/booking-charts.ts` | Pure helpers for the chart endpoints (#4565): `pickChartLocale` / `chartLocale(event)` (the page's `locale` query when supported, else `requiredLocale`; never a cookie), `chartTimezone(event)` (`croutonBookings.timezone`, the zone bookings are stored in), `countBySlotLabel` (by-slot: slot ids → `resolveSlotLabels` labels, merged across locations, most booked first), `groupByMonth` (by-date: one item per month in the bookings timezone, labelled like « janv. 2026 »). Tests: `test/booking-charts.test.ts` |
| `server/db/schema.ts` | Re-export NuxtHub scans so consuming apps pick up the 5 collection tables in `db:generate` (velo: "No schema changes" after the move) |
| `schemas/` | Field descriptions of the collections, read by the manifest for AI hints. **Not** generated from any more (#2278): the source of truth is `collections/*/server/database/schema.ts`. Change both together |
| `seed/index.ts` | Seed provider (`@fyit/crouton-bookings/seed`, #696) — one settings row (statuses + groups) + demo locations (two courts with time slots, one rental without slots (stock 8), and a Bike Shed (two slots, full day, three products)) + a few bookings, so previews open populated; each location has GeoJSON coordinates of its city (Antwerpen, Gent, Brugge, Leuven) so the Map block — and Panel's Map toggle in apps with crouton-maps — shows pins (#4948) |

**Note:** Since #2278 the collection composables (`useBookingsBookings()`, `useBookingsLocations()`, …), tables and CRUD routes ship from this package (`collections/*`). A consuming app only extends `@fyit/crouton-bookings`; it generates nothing for bookings and lists nothing in `crouton.config.js` for it. `features.bookings` in that file only carries the email configuration. Changing a column = edit `collections/<name>/server/database/schema.ts` here, then `db:generate` in each app.

## Architecture

### Components (Prefixed: CroutonBooking)

```
CroutonBooking
├── Slot/
│   ├── Indicator.vue   - Visual slot indicator; its hover highlight (hoverBooking) reacts to mouse/pen only — touch is ignored (#4302)
│   └── DayRows.vue     - CroutonBookingsSlotDayRows — one day's slot grid (one Indicator row per location; the most-slots location as dots, others as bars), shared by Calendar.vue and the New booking picker (#4948)
├── Panel.vue           - Main booking sidebar (CroutonBookingsPanel; self-fetches via useBookingsList); the admin full-screen modal draws `CroutonFullscreenHeader` (← + title) above the Panel; the Panel forwards nothing to the calendar's `#header-end` (#5197); the month label also runs `store.goToToday`; `CalendarFoldHandle` at the left end of that row (`#header-start`) folds month ↔ week (#4516)
├── LayoutCalendar.vue  - CroutonBookingsLayoutCalendar: the « Calendar » placeable layout block (#709), registered in croutonLayoutBlocks as `bookings-calendar` (compound, minWidth 520, minHeight 480, fill); the deterministic layout pass picks it → calendar-primary. Composes Locations (`look: 'tabs'`) + Options / Calendar (only, week) / Map / List in one container-query column, fed by one `bookings` copy (`source: 'bookings'`, `bookings-calendar` feed with a `part` event router); renders no Panel and no crouton-layout component (bookings must not depend on crouton-layout). Top row and calendar are `shrink-0`. Spacing (#5907): an inner grid with no outer padding; `BOOKINGS_LAYOUT_GAP` (`utils/layout-gap.ts`, `var(--ui-layout-gap, calc(var(--spacing, 0.25rem) * 3))`, so 12 px without crouton-layout) is the top row's and the week sticky wrapper's padding-bottom (on their background, so it is in `--bookings-sticky-top` and stays while scrolling) and the Map + List area's gap; the flat month's grid has it as margin-bottom; the tabs take the free width and the block's own `@xl` query sizes the Options column (⚙︎ 2.5rem narrow, ≥16rem wide); the calendar row is its natural height (CalendarOnly `natural`, no own scroll); Map + List share one scroll area (min 12rem) passed to the List as `scrollRoot`; when the fixed rows don't fit (month view) the whole block scrolls as one. Sticky top: the tabs row and, in week view, the calendar row sit in one `sticky top-0 bg-default` wrapper (`data-part="sticky"`); in month view the wrapper, the calendar row, CalendarOnly and Calendar (`flatMonth`) are `contents`: the tabs row and the month title row (at `--bookings-sticky-top`, the tabs row's height) stick, the month grid scrolls away with the list, and in a bound box the block root is the one scroll (the List's `scrollRoot`) (the view is read from CalendarOnly's exposed `view`, no event). The tabs are the sideways-scrolling row (as on the Panel, #4471; the ⋯ only manages locations); the Options cell is `items-center` with them; the Map gets `cooperativeGestures` (two fingers to pan). Height-bound or not is read once on mount from the root's computed `overflow-y` (the layout box adds `overflow-auto` only when it has a fixed height): bound → the Map + List scroll area above; a box that grows with its content (#5286) → no inner scroll, Map + List at natural height, List `scrollRoot: 'page'`. Without a feed (page editor, builder canvas) it shows the empty arrangement (#5256). Tests: `test/layout-calendar.test.ts`, `test/layout-gap.test.ts`, e2e `bookings-calendar-block.smoke.spec.ts`.
├── Layout/             - ATOMIC layout blocks (#924, "bookings-from-blocks" gap test) — the Panel's sub-surfaces broken out so a user can reassemble the native layout from `croutonLayoutBlocks`. List, Filters, Locations, Map, Chart, CalendarOnly and Create take props and emit events. They draw no outer padding: the layout's `--ui-layout-gap` gives the space around and between them (#5851, #5907); every block root insets focus outlines (`[&_:focus-visible]:-outline-offset-3`). They are fed by the `bookings` layout store (one load per source; scope is the source's `options.scope`, e.g. `bookings#mine` with `{ scope: 'personal' }`; leaves name `source: 'bookings'` inside a `CroutonLayoutStoreScope`). Mount tests: `test/layout-blocks-props.test.ts`, `test/layout-gap.test.ts` (no outer padding, focus inside). `openable: true` on calendar, map, chart, create (not list: no source on its own) — offered in the page button row's « Bloc » mode (#5532).
│   ├── List.vue         - CroutonBookingsLayoutList (`bookings-list`) — the list, props in / events out (`dateClick`, `newBooking`, `created`, `cancel`, `updated` → the store refreshes after an edit/cancel, #4562; `attach`/`detach` on mount/unmount, so a calendar's Automatic date tap knows a list reads the same copy, #3652); optional `scrollRoot` (the composed Calendar's Map+List area, or `'page'` = no own scroll, the page scrolls); without it the block scrolls its own box (#5256); setting `variant` full|widget (default full; `variants: ['full', 'widget']`, any unknown value draws the full list); `widget` draws `ListWidget` and emits no `attach`/`detach`; it re-emits the widget's `updated` (a booking tapped in the widget was saved or cancelled, #6138) and passes `activeLocationFilter` to it (a widget is not a list for the calendar's Automatic tap); switching while mounted emits `detach` (to widget) / `attach` (back) (#6112)
│   ├── ListWidget.vue   - CroutonBookingsLayoutListWidget — the list's widget form: the next three bookings (date, location, who; `utils/upcoming-bookings.ts`) and one line « N upcoming » (`bookings.list.upcomingCount`; none → `bookings.list.noUpcoming`); `now` is set after mount, so the server and the first client render draw three skeleton rows (the server's UTC clock never decides today) (#6112); each row is a button: a tap opens that booking in place in `BookingCreateCard` (like the full list's pencil); while it is open a reload keeps the form and the rows as they were; save/cancel closes it and emits `updated`, close emits nothing (#6138). Tests: `test/layout-list-widget.test.ts`
│   ├── CalendarOnly.vue - CroutonBookingsLayoutCalendarOnly (`bookings-calendar-only`) — just the grid; props in / events out (`select`/`dayClick` with its `dateTap`, `update:filters`, `hoverBooking`, `today`, `update:date`); own settings `dateTap` auto|list|none|create (`resolveDateTap` in the store: auto = scroll the list when one reads the copy, else open the form; create opens the new-booking form: in a New booking block on the copy, else the list, else a pop-up (`UModal`) from the tapped calendar only — `createPopupFor`; `select`/`dayClick` carry the calendar's `useId()`; the pop-up emits `created`/`cancel`, #2562), `view` week|month, `allowViewSwitch` (fold handle); its week/month view is its own state, not the store's `calendarView` (owner, 2 Dec, #3652)
│   ├── Create.vue       - CroutonBookingsLayoutCreate (`bookings-create`) — the New booking card: a day picker (core `CroutonCalendar` picker) showing the big calendar's per-day slot grid via `SlotDayRows`, scaled down to the picker cell (`utils/day-indicators.ts`, shared with Calendar.vue, follows the filters) or, once a day is chosen, `BookingCreateCard`; read-only shows a note; `attach`/`detach` count it in the store's `createReaders`; it shows the form for a create opened from the card or a calendar, while one opened from the list stays in the list (#4879)
│   ├── Locations.vue    - CroutonBookingsLayoutLocations (`bookings-locations`) — selectable location list; emits `toggle-location` → the store's location filter (one location at a time, #4471) (the map version is `Map.vue`, #4948); setting `look` (`list` default / `tabs`; not `style` — Vue parses that as CSS — and not `variant`, which the layout renderer sets); `tabs` renders LocationTabs (« Tous » + dots, ⋯ menu for admins, no-locations prompt) and emits `update:locations` / `add-location` / `edit-location` (#5256)
│   ├── Map.vue          - CroutonBookingsLayoutMap (`bookings-map`) — wraps `PanelMap` (`fitAll`, at the Panel's own map height — a Fit block, #5154); a hint without the maps layer or without coordinates; a pin tap emits `toggle-location` → the store's location filter (#4948); while an Options block is mounted on the copy it follows the store's `showMap` (renders nothing when off); alone it shows as before (#5256)
│   ├── Chart.vue        - CroutonBookingsLayoutChart (`bookings-chart`) — CroutonChartsWidget for a bookings chart preset (`preset` setting) with the store's filters as `query` (`utils/chart-query.ts`); a hint without the charts layer (#2604)
│   └── Filters.vue      - CroutonBookingsLayoutFilters — Options (`bookings-filters`, id kept, #5256) — Show cancelled + Map (Map only with `canShowLocationMap`); buttons from a 16rem box (`@3xs`), else one ⚙︎ popover; emits `update:filters`, `update:showMap`, `attach`/`detach` (counted as `optionsReaders`). The location tabs moved to Locations `look: 'tabs'`. Tests: `test/layout-options.test.ts`
├── Calendar.vue        - Calendar date picker
├── CalendarFoldHandle.vue - icon-only toggle (`calendar-days` in week, `calendar-minus-2` in month; tap/Enter/Space) that switches calendarView month ↔ week (#4516)
├── List.vue            - Bookings list; `listToggles` (Panel only) puts Show cancelled / Map (Map only with coordinates and the crouton-maps layer, `canShowLocationMap`) on the first month label, or atop a loading/error/empty list (#4492); the month label starts at the list's left edge, no leading rule (#5197)
├── ListToggles.vue     - the Show cancelled / Map text toggles List.vue renders (Panel) and the Options block renders when wide (internal)
├── BookingCard.vue     - Individual booking card
├── BookingCreateCard.vue - Booking creation form
├── LocationTabs.vue   - CroutonBookingsLocationTabs: one sideways-scrolling location tab row (optional "All"; admin "⋯" menu — one line per location (colour dot + title; emits `edit` with that `LocationData`), then Add location (emits `add`); the same list on "All" or a location, built by `locationMenuItems` in `utils/location-tabs.ts` (#4832); tabs hidden with one location), shared by the panel and the booking form (#4471)
├── DateBadge.vue       - Date display badge
├── PanelFilters.vue    - Filter controls; `viewToggles` (default on) = Panel mode: only the admin no-locations prompt renders; with `viewToggles` off it renders the Show cancelled text toggle (`ListToggles`, #4562) and the location tab row (no block uses `viewToggles=false` any more since the Options block, #5256 — cleanup follow-up); in the Panel, Show cancelled and Map live on the list (#4492)
└── PanelMap.vue        - Map display (Panel's map; opt-in `fitAll` used by the `bookings-map` block; the `fill` prop was removed with #5154)
```

### API Endpoints

| Path | Method | Purpose |
|------|--------|---------|
| `/api/crouton-bookings/teams/[id]/availability` | GET | Booked slots for a date range, plus each date's `bookings` (`product`, `quantity`, `slotIds`; full day = `['all-day']`) |
| `/api/crouton-bookings/teams/[id]/customer-bookings` | GET | Get user's bookings with email stats |
| `/api/crouton-bookings/teams/[id]/customer-bookings-batch` | POST | Submit cart (batch checkout). Refuses with 400 (bad/over-limit quantity), 404 (unknown or other team's location), 409 (no room left; earlier rows of the request are removed). Capacity is checked inside the INSERT so racing requests can't overbook. Each stored booking records one Activité entry (`crouton:activity`, collection `bookingsBookings`, awaited; a hook failure is logged, never fails the save; nothing on a refusal, #4690) |
| `/api/crouton-bookings/teams/[id]/customer-locations` | GET | Get accessible locations |
| `/api/crouton-bookings/teams/[id]/monthly-booking-count` | GET | Get user's monthly booking count for a location |
| `/api/crouton-bookings/teams/[id]/calendar-bookings` | GET | Calendar view of bookings (no emails; every team member sees all the team's bookings, limited to id/location/date/slot/quantity/status/product) |
| `/api/crouton-bookings/teams/[id]/bookings/[bookingId]` | PATCH | Update a booking (owner or team admin; others get 403); accepts `quantity` (whole number ≥ 1, re-checked against stock, 409 when it doesn't fit, #4112); a saved change (incl. cancel) records one Activité `update` with before/after (#4690) |
| `/api/crouton-bookings/teams/[id]/bookings/[bookingId]/resend-email` | POST | Resend email (if enabled; 409 when the team switched booking emails off) |

Collection endpoints `bookings-{bookings,locations,settings,emailtemplates}` POST / PATCH / DELETE record one Activité entry each after a successful save (`crouton:activity`, `collection` = registry key e.g. `bookingsLocations`, before = plain table row, awaited; a hook failure is logged, never fails the save; nothing on a refusal; `emaillogs` not recorded, #4689). Tests: `test/collection-activity.test.ts`

### Counting (#4061)

Free places are counted per product, per day, per slot:

`left(product, day, slot) = stock − summed quantity of that product's non-cancelled bookings that day holding that slot or the full day`

- A location with no named slots has one implicit full-day slot.
- A full-day booking holds every slot; a full-day request needs room in every slot.
- A booking with no `product` (old rows) counts against every product of its location; a stored quantity below 1 counts as 1.
- A location is fully booked on a day only when every product it lists is at 0 in every slot; a location listing no products is left out of the day check.
- The old slot `capacity`, location `quantity` and inventory switch are gone from the schema and the database (#4172 removed the readers, 5b.2 the columns). A location has no slots when its `slots` list is empty, and then books `['all-day']`.
- The pure rule is `app/utils/capacity.ts` (`leftFor`, `fitsCapacity`, `isLocationFull`, `parseLocationProducts`); the calendar's `isDayFullyBooked` (`app/utils/day-availability.ts`) and the cart pre-check use it; `guardSql` is the same rule in SQL. The booking form counts with it too (#4110): `useBookingCart` counts per product, cart-aware, through `utils/product-left.ts` (`getSlotRemaining`, `maxQuantity` for the picked `formState.productId` — auto-picked when the location lists one; a location change resets product, slots, group and amount (1), and a product the location doesn't list is dropped (#4331)), and every cart item carries `productId` and `quantity` (default 1) at every location; a location without slots (an empty `slots` list, `hasSlots` false) books `['all-day']` by itself, never the old `inventory` id. `Calendar.vue` marks each slot full / partly booked / cancelled and shows `booked / stock` through `utils/slot-marks.ts` (built on `utils/slot-status.ts`, per-slot booked/stock over all listed products, #4111). The create card (`BookingCreateCard.vue`, #4112) shows locations as the shared `CroutonBookingsLocationTabs` row (#4471), product buttons when `showProductPicker` (`utils/product-picker.ts`) is true (the product list comes from `useBookingCart().teamProducts`, not awaited, so the card draws at once — #4314), slot buttons as `label (N free)` and a `UInputNumber` drawn `booked/free` capped at `maxQuantity`; with nothing free (`maxQuantity` 0) it shows a 'Fully booked' badge instead (#4331); an edit sends `product` + `quantity` (`editBookingBody` in `utils/booking-form.ts`).

**Products (`products`, #3967).** A location lists the team products it offers as `[{ product, stock }]` (a `catalog_products` id, stock ≥ 1, each product once, own team only). The location form's Bookings tab edits this list (pick a team product, set its stock ≥ 1, add/remove; an emptied list saves as `[]`) through `app/utils/location-products-edit.ts`, tested in `test/location-products-edit.test.ts` (#4087). A booking carries `product`. Existing rows were converted by the `*_products_per_location.sql` migration (one `loc-<id>` product per location). A location saved without products gets the same own product with stock 1, named in the app's default language (`croutonI18n.defaultLocale`, #4236) (`ensureLocationProducts` in `server/utils/location-products.ts`, #4044; the location POST/PATCH routes and the velo/booking-demo seeds call it). A booking always carries a product of its own location (`resolveProduct` in `server/utils/booking-capacity.ts`, on every write): a named product must be listed (else 400 "Unknown product"), none named → the location's only product, two or more listed → 400 "Pick a product", none listed → 400. Counting uses `stock` per product (see Counting); stock is read from `bookings_locations.products` inside the guarded statement, so a product unlisted after validation is refused (409). Deleting a catalog product that a location of the team still lists is refused (409, 'Still offered by N location(s): …. Remove it there first.', ≤5 titles in the app's default language): `server/plugins/catalog-delete-guard.ts` → `productBlockers` in `server/utils/product-in-use.ts` (#4278). Bookings that carry the product never block it.

**Full day (`offerFullDay`, #2261).** A location with no named slots offers only the built-in
`all-day` slot (`ALL_DAY_SLOT`). A location with named slots can switch `offerFullDay` on to
offer it *next to* them. In one booking the full day can't be combined with another slot (400).
Across bookings it takes one unit from every slot (see Counting), so at stock 1 it can't share a
date with another booking; at stock ≥ 2 it can. The booking form follows the stock rule too;
it only refuses the full day combined with another slot in one booking, and a schedule-closed
slot (closing any slot also closes the full day that date). The pure helpers:
`app/utils/full-day.ts` (`withFullDay`, `isBlockedByFullDay`,
`fullDayConflict`), tested in `test/full-day.test.ts`. `useBookingCart`'s `isSlotDisabled(id, [])`
asks "booked/full/closed?" regardless of the current ticks.

## Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',  // bundles crouton-auth
    '@fyit/crouton-bookings',
    './layers/bookings' // Generated collections
  ],

  // Optional: Enable email module
  runtimeConfig: {
    croutonBookings: {
      email: { enabled: true }
    },
    public: {
      croutonBookings: {
        email: { enabled: true }
      }
    }
  }
})
```

## Common Tasks

### Add a New Composable

1. Create file in `app/composables/useNewFeature.ts`
2. Export composable function
3. Will auto-import via Nuxt layer

### Add a New Component

1. Create in `app/components/[Category]/MyComponent.vue`
2. Component auto-registers as `CroutonBooking[Category]MyComponent`

### Add a New API Endpoint

1. Create in `server/api/crouton-bookings/teams/[id]/endpoint.get.ts`
2. Use `defineEventHandler`
3. Import utilities from consuming app context (layer pattern)

### Modify Availability Logic

1. Counting is `app/utils/capacity.ts` (+ `app/utils/product-left.ts` for the cart)
2. `useBookingCart` (`getSlotRemaining`, `maxQuantity`, `canAddToCart`) wires it to the form
3. `app/composables/useBookingAvailability.ts` only fetches the per-date bookings and parses slots/rules

### Customize Email Behavior

1. Edit `server/utils/booking-emails.ts` for utilities
2. Apps override `resend-email.post.ts` for custom logic
3. Email module is opt-in via `croutonBookings.email.enabled`; a team admin can also switch a team's booking emails off in Booking settings (`bookings_settings.sendEmails`, default on — off if any of the team's settings rows says off): sends are then logged as `skipped` and resend returns 409

### Manage Email Templates

Navigate to `/dashboard/[team]/settings/email-templates` to manage email templates.

**Available Variables:**

| Variable | Description | Example |
|----------|-------------|---------|
| `{{customer_name}}` | Customer's name | John Doe |
| `{{customer_email}}` | Customer's email | john@example.com |
| `{{booking_date}}` | Formatted booking date | Monday, January 15, 2024 |
| `{{booking_slot}}` | Time slot(s) | 10:00 - 11:00 |
| `{{location_name}}` | Location name | Main Office |
| `{{location_title}}` | Location title | Downtown Branch |
| `{{location_street}}` | Street address | 123 Main St |
| `{{location_city}}` | City | Amsterdam |
| `{{location_address}}` | Full address | 123 Main St, Amsterdam |
| `{{team_name}}` | Team/business name | Amsterdam Tennis Club |
| `{{team_email}}` | Team contact email | info@amsterdamtennis.nl |
| `{{team_phone}}` | Team contact phone | +31 20 987 6543 |
| `{{booking_reference}}` | Booking reference number | BK-2025-0124 |

**Trigger Types:**

| Trigger | When Sent |
|---------|-----------|
| `booking_created` | When a new booking is made |
| `reminder_before` | `daysOffset` days before the booking date (local day in `croutonBookings.timezone`), sent once by the daily `bookings:scheduled-emails` job (07:00 UTC) in apps that schedule it |
| `booking_cancelled` | When a booking is cancelled |
| `follow_up_after` | `daysOffset` days after the booking date, sent once by the same daily job |

**Scheduled emails (#3930):** the package ships the task (`server/tasks/bookings/scheduled-emails.ts` → `runScheduledBookingEmails` in `server/utils/scheduled-emails.ts`) but never schedules it. An app opts in from its own `nuxt.config.ts` under `$production` plus a Cloudflare preset check (never in `nuxt dev`) — `nitro.experimental.tasks`, an explicit `nitro.tasks` handler path and `nitro.scheduledTasks` — with a matching top-level `triggers.crons` in `wrangler.jsonc` and an explicit `triggers.crons` in `env.staging` (Wrangler otherwise inherits it): velo repeats the daily cron there (#4343), because the team "Send emails" switch (#3929) gates every send; use `[]` for a staging that must stay timer-free. See `apps/velo`. Per-PR previews strip `triggers`. The job skips cancelled bookings, sends only the due template (`templateIds` option on `sendBookingEmails`), and never re-sends a booking + template already logged to that customer. Admins can run it now for one team: `POST /api/crouton-bookings/teams/[id]/scheduled-emails/run` → `{ sent, skipped, failed }`.

**Using the Editor:**

The email template editor supports:
- Rich text editing via TipTap
- Variable insertion by typing `{{` to trigger autocomplete
- Live preview with realistic demo data
- Translation tabs (one per language in the app's `crouton.config.js`) for multilingual templates
- Location selector (specific location or "All Locations")
- Responsive layout (side-by-side on desktop, tabs on mobile)

**Demo Data for Preview:**

The `useBookingEmailVariables()` composable provides realistic demo data for previews:

```typescript
const { variables, getPreviewValues, demoData } = useBookingEmailVariables()

// Demo customer: Emma van der Berg, emma.vanderberg@gmail.com
// Demo booking: Friday, January 24, 2025 at 14:00 - 15:00
// Demo location: Court A, Sportlaan 42, Amsterdam
// Demo team: Amsterdam Tennis Club
```

## Dependencies

- **Required**: `@fyit/crouton-core` (bundles `@fyit/crouton-auth`), `@fyit/crouton-calendar` (extended by this layer; owns the swipeable week/month views and swipe logic — `Calendar.vue` supplies the `#day` content and forwards `#header-end` / `today`, #2574, #4516), `@fyit/crouton-catalog` (extended by this layer; owns the shared team product list)
- **Optional**: `@fyit/crouton-email` (for email features)
- **Peer**: `@nuxtjs/i18n` (auto-included)

## Table Naming Convention

Package expects tables prefixed with `bookings`:

| Schema | Table Name |
|--------|------------|
| booking.json | `bookingsBookings` |
| location.json | `bookingsLocations` |
| settings.json | `bookingsSettings` |
| email-template.json | `bookingsEmailtemplates` |
| email-log.json | `bookingsEmaillogs` |

## i18n Keys

Translations in `i18n/locales/{en,nl,fr}.json`; which of them load is decided by the app's `crouton.config.js` `locales` (via `getLayerLocales`):

```
bookings.
├── charts.*         - Chart preset titles (`charts.<preset>.title`, used by `app/plugins/charts.ts`) + the chart block's hints (`needsCharts`, `unknownPreset`) + the presets' filter labels (`charts.filters.location` / `.status`, #3949)
├── sidebar.*        - Sidebar UI
├── cart.*           - Cart UI
├── form.*           - Form labels
├── status.*         - Booking statuses
├── confirm.*        - Confirmation dialogs
├── buttons.*        - Action buttons
├── meta.*           - Metadata labels
└── common.*         - Common terms
```

## Demo Seeding (`@fyit/crouton-bookings/seed`)

Part of the composable seeding system (epic #82, contract in
`@fyit/crouton-core/shared/seed`). Provider id `bookings`, `dependsOn: ['auth', 'catalog']`:

- **Settings:** one `bookings_settings` row with three statuses
  (confirmed/pending/cancelled) and two age groups (adults/youth), each an
  option item (`{ id, value, label, translations }`) so booking `status`/`group`
  values resolve to readable, translated labels in the admin list.
- **Locations:** four `bookings_locations` — two courts with named time slots,
  one rental without slots (its product's stock is 8), and a Bike Shed with two
  slots, `offerFullDay` and three products (cargo-bike 3 / kids-bike 5 /
  kayak 8). Titles carry `nl`/`en` translations.
- **Bookings:** five `bookings_bookings` referencing those locations/slots,
  dated `unixepoch() + N*86400` so they always sit in the near future (the Bike
  Shed one names its product, cargo-bike; the others book their location's
  first product). Rows with slots store a JSON array of slot ids (`["slot-0900"]`); the slotless row stores
  the JSON literal `null` (read as full day; new live bookings store
  `["all-day"]` since #4172; the `slot` column is NOT-NULL JSON).

Pure module (references `bookings_*` table/columns by name, loads under jiti).
Idempotent — stable `seedId(...)` ids upsert in place. Every NOT-NULL column is
set explicitly because Drizzle `$default(...)` is ORM-time, not a SQL DEFAULT.
Run via an app's `crouton-seed` / `db:seed:*` scripts.

**Deploy check (#3751):** an app whose review login must land on this demo data lists the
tables in `reviewLogin.requireData` (`deploy.config.json`, e.g. booking-demo:
`["bookings_locations", "bookings_bookings"]`). The deploy's review-login step then logs the
seeded team's row counts and advertises no login if any is 0 (`scripts/seed-review-login.mjs
--require-data`).

## useFetch keys carry the team (#3751)

Every `useFetch` in `useBookingsList`, `useBookingCart` and `useBookingOptions` has the team
id in its `key` (e.g. `crouton-booking-list-locations-<scope>-<teamId>`). With a fixed key
and no `watch`, Nuxt does **not** re-fetch when only the URL changes, so a fetch that ran
before the team was known (URL still empty) never ran again once the team arrived — after a
sign-in, the blocks page showed "No locations yet" for a team full of data. Rules for a new
fetch here: put the team id (or anything else the URL depends on) in the key; keep the key
identical across components that should share one call, and set `dedupe: 'defer'` on it:
every owner of a reactive key re-runs it when the key changes, and Nuxt's default `'cancel'`
aborts the others' requests (#3789). Manual refreshes pass `{ dedupe: 'cancel' }` so a save
still gets fresh data. Don't add a `watch:` to paper over a fixed key. Covered by
`test/team-keyed-fetch.test.ts`.

`useBookingsList` loads on the server (#5253): the team id comes from crouton-auth's
`useTeamState()` (set by the team middleware before render, sent to the browser in the
payload), falling back to `currentTeam`; the browser reuses the server's answer without a
second request. It used to be `server: false` because the team was thought to be
browser-only. `loading` still means no answer yet (idle or pending, #5243): signed out there
is no team id, nothing is fetched on either side, and both draw the placeholder. Covered by
`test/bookings-list-server-load.test.ts` and `test/bookings-list-ssr-loading.test.ts`.

## Testing

Test app at `apps/test-bookings/`:

```bash
cd apps/test-bookings
pnpm crouton generate  # Generate collections
npx nuxt db:generate   # Generate migrations
npx nuxt db:migrate    # Apply migrations
pnpm dev               # Start dev server
```

## Naming Conventions

```
Component: CroutonBooking[Category][Name]
Composable: useBooking[Feature], use[Domain]Settings
API: /api/crouton-bookings/teams/[id]/[resource]
Type: [Domain][Entity] (e.g., BookingWithRelations)
Table: bookings[Collection] (e.g., bookingsBookings)
```

**Capacity guard (#3379):** every booking write (cart batch, `bookings-bookings` POST, both PATCH routes) goes through `server/utils/booking-capacity.ts` — `validateSelection` + one parameter-bounded SQL `guardSql` checked in the writing statement (quantity is a whole number ≥ 1 at every location, default 1; the guard sums quantity of the same product, or product NULL, per requested slot against that product's stock, #4061); the batch is all-or-nothing (`runAtomic`) (D1: one raw `$client.batch` of bound statements — drizzle's `db.batch` can't batch `db.run()` there, #3968; tested in `test/run-atomic-d1.test.ts`). The cart sends `day` (YYYY-MM-DD) so the booked day is the one picked, not the browser's UTC instant.
