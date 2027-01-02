# CLAUDE.md — E2E Test Harness

End-to-end smoke tests that prove a **real generated crouton app** still boots,
authenticates, and does CRUD. Run them when bumping dependencies or changing
crouton packages — if a consuming app would break, this catches it.

## Layout

```
e2e/                         # the harness (Playwright) — NOT a workspace package
  playwright.config.ts       # config; targets a fixture, sets up projects + webServer
  helpers.ts                 # shared, non-test module (config, auth flow, manifest loader)
  open-db.cjs                # openDb(fixtureDir): the fixture's local sqlite, waits up to 10 s for a lock (CJS so node:test can load it, #5789)
  auth.setup.ts              # 'setup' project: log in / register + create team, save state
  auth.smoke.spec.ts         # auth feature itself: logout/re-login, logged-out guard, team switch (logged-out guard uses /admin/<team> when the fixture has no collections)
  collection.smoke.spec.ts   # generic, manifest-driven list + CRUD checks
  surface.smoke.spec.ts      # generic, manifest-driven package-surface checks (optional)
  card.smoke.spec.ts         # generic, manifest-driven: a name-resolved collection card renders in the List layout (with-bookings, #2824)
  i18n.smoke.spec.ts         # generic, manifest-driven locale-switch check (optional)
  maps.smoke.spec.ts         # generic, manifest-driven maps mount + live geocode check (optional)
  account-overlay.smoke.spec.ts # manifest-driven (minimal): pill → account settings keeps the URL, one overlay, labels unclipped at 380px + desktop; /account?tab= lands on afterLogin with the overlay on that section (#3242)
  session-expiry.smoke.spec.ts # manifest-driven (minimal): login ends while a page is open → $fetch and useFetch both open the login window over the page (address unchanged), text kept after sign-in; same on a page with unsaved changes (useLeaveGuard) — no leave question, save works after sign-in; signed-out visitor and refused helper token stay put (#5966)
  a11y.smoke.spec.ts         # generic, manifest-driven axe-core accessibility scan (per surface)
  assets.smoke.spec.ts       # with-assets only: upload a file via Media → it shows in the grid without a reload (#2315)
  bookings-fullscreen.smoke.spec.ts # with-bookings only: phone: no inline calendar; full screen keeps week/filter/day/view across close+reopen (#3079), one toolbar row + one labelled close, month leaves ≥200px for the list (#3046); desktop keeps the inline calendar
  bookings-calendar-block.smoke.spec.ts # with-bookings only: a saved « Calendar » block in the layout builder's Preview shows Options' Show cancelled button at 1024px and the ⚙︎ at 360px; month view sticks the title row, not the grid; at 360px the location tabs are one sideways-scrolling row, and the ⋯ menu only manages (#5256)
  tab-rows.smoke.spec.ts     # with-bookings + with-sales: at 390×844 the shared tab bar, the booking card's location tabs and kassa's category tabs (view + edit) scroll sideways only — computed overflow-y hidden, scrollTop 0 after a vertical wheel (#4330, #4386)
  pill-space.smoke.spec.ts  # minimal + with-assets + with-pages: at 390×844 the collection list (list + grid), Uiterlijk, /super-admin, the media grid and the pages workspace sidebar: the page scrolls and the last item ends on screen (no pill floats over admin pages since #5194; workspace sidebar: its own scroller); the Uiterlijk save bar clears it; a collection in a layout pane gets no end space; 1280 has no extra space (#4571, #4594)
  pill-on-top.smoke.spec.ts # minimal: on admin pages no pill floats; at 390×844 it is in the ☰ menu and its menu opens upward, at 1280 it is in the sidebar footer (#5194; replaced the #5077 on-top check)
  document-scroll.smoke.spec.ts  # minimal: at 390×844 admin pages scroll the page with a sticky top bar; opted-out tools and 1280 keep the fixed box (#4594); minimal + with-pages + with-bookings: at 390×844 html and body have the admin frame's colour and exactly the colour the screen paints (light + dark; layout builder, collection list, Members, Pages workspace and under the page editor, Bookings), Safari's bottom-edge pick finds that one colour on the layout builder, the ☰ menu and page editor slide-overs run past the bottom, the pick finds their colour and their last item still ends on screen; 1280 leaves html untouched (#5086)
  team-theme.smoke.spec.ts   # any fixture: after a fresh sign-in (boot on /auth/login), Uiterlijk loads (#4551) and the team's theme applies with no reload (#4563)
  mcp-oauth.smoke.spec.ts    # with-mcp-oauth only: MCP sign-in (DCR + PKCE, French consent, refresh); T2 boots a second dev server with CROUTON_MCP_OAUTH=0 on its own port/build dir (#4096)
  page-tools.smoke.spec.ts   # with-page-tools only: script sign-in, then list/read/edit/save through the page tools, 401 without a token (#5945); list_layout_blocks names the eight bookings blocks (#5986); list_translations with a search finds table.search in the language files (#6155)
  printing.smoke.spec.ts     # with-sales only: four-tier order→print→done + transport-routing (#1324) + router self-pairing (#1366) smoke vs an in-test fake :9100 printer (optional)
  team-requests.smoke.spec.ts # with-sales only: Team › Uitnodigingen / Leden ask for their list at most twice in 8 s, no reload loop (#4720)
  public-locale.smoke.spec.ts # with-pages only: server HTML of /<team>/<loc> (and a nested page) has lang=<loc>, the menu and labels in <loc>, over fr→nl→fr→en back to back; a client-side fr→nl→fr move switches them without a reload (#4417); first Tab on each language is the skip-to-content link and Enter moves focus to `<main id="main-content">` (#4422)
  page-editor-html.smoke.spec.ts # with-pages only: a page stored as HTML (text + image) opens with its content in an editable editor, opening sends no save, and typing + Save + reload keeps old text, image and new text (#5615)
  page-editor-offline.smoke.spec.ts # with-collab only: with a page open, its room socket is dropped and refused (routeWebSocket); typing + Save keeps the same editor and stores the word, reconnecting gives no page error, and a second window opens the page with the word once (#5639)
  page-editor-html-reset.smoke.spec.ts # with-collab only: a page stored as HTML, type a word, Reset to last save (opened from History) brings the old text back; Save + reload keeps old text and the new word (#5697)
  page-editor-confirm-on-top.smoke.spec.ts # with-collab only: Reset (1280 + 390 px) and Restore (390 px) questions take a normal click on top of History / the phone sheet (#5760)
  feedback-errors.smoke.spec.ts # with-devtools only: a component error after loading leaves the page standing and is logged once; a start-up error still gives the error page and is logged (#5626)
  .auth/                     # generated storageState + team slug (gitignored)

fixtures/                    # the apps under test — real crouton apps, one per config
  minimal/                   # core + auth + i18n, one 'items' collection
  with-pages/                # + @fyit/crouton-pages   (surface: pages workspace)
  with-bookings/             # + @fyit/crouton-bookings (surface: bookings admin)
  with-assets/               # + @fyit/crouton-assets  (surface: CroutonAssetsPicker mounts, not the stub; upload → list refresh)
  with-collab/               # + @fyit/crouton-collab + @fyit/crouton-pages + @fyit/crouton-events (activity log; realtime collab UI mounts; the page editor survives a dropped connection, #5639)
  with-maps/                 # + @fyit/crouton-maps    (maps: map mounts in form + live Nominatim geocode)
  with-sales/                # + @fyit/crouton-printing + @fyit/crouton-sales (four-tier print + pairing smoke vs an in-test fake :9100 printer)
  with-devtools/             # + @fyit/crouton-devtools + @fyit/crouton-feedback (feedback glasses launcher mounts via devtools installModule)
  with-relations/            # core only: categories ← products (categoryId refTarget FK); CRUD both + CroutonFormReferenceSelect mounts
  with-mcp-oauth/            # crouton-auth as the MCP sign-in provider + @fyit/crouton-mcp-toolkit (genericTools: false); no collections; runs mcp-oauth.smoke.spec.ts, flag on and off (#4096, #4127)
  with-page-tools/           # + @fyit/crouton-pages + @fyit/crouton-collab + @fyit/crouton-mcp-toolkit with mcpOAuth (page tools) + @fyit/crouton-bookings/-maps/-charts (layout blocks, #5986); runs page-tools.smoke.spec.ts, signed in by scripts/eval-golden/site-sign-in.mjs (#5945)
  <name>/                    # add more here
    e2e.manifest.json        # declares what to smoke (collections, fields)
```

> ⚠️ Fixtures live in `fixtures/`, **not** `tests/`: pnpm hardcodes ignoring
> `test/` and `tests/` directories during workspace discovery, so a fixture app
> there would be silently invisible (`pnpm --filter` finds nothing).

## Running

```bash
pnpm test:e2e                          # default fixture (minimal)
E2E_FIXTURE=with-pages pnpm test:e2e   # another fixture
```

> **The auth env is now self-provided** — `webServer.env` in `playwright.config.ts`
> defaults `BETTER_AUTH_SECRET` to `dev` and `BETTER_AUTH_URL` to
> `http://localhost:3000`, and each fixture also commits a dummy `.env`. So no
> env prefix is needed locally. Exporting `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL`
> still works and **overrides** the defaults (this is how CI passes its
> placeholder). If a fixture's committed `.env` is wiped *and* nothing is
> exported, crouton-auth refuses to mint sessions and `auth.setup.ts` fails with
> "Could not authenticate test user."

The config's `webServer` boots `pnpm --filter e2e-fixture-$E2E_FIXTURE dev` on
`:3000` (or reuses a server already running there). One fixture per run — they
all use port 3000. Each fixture has its own local sqlite DB under `.data/`.

> A fresh checkout/worktree must **build the fixture's workspace deps first** (the
> dist-consumed `@fyit/*` packages), or the dev server can't load `@fyit/crouton-core`:
> `pnpm --filter "e2e-fixture-<name>^..." build` (this is what CI does).

### Type-safety gate (#197)

Each fixture carries a `tsconfig.json` (`extends ./.nuxt/tsconfig.json`) **so its
type-check stays scoped to that fixture** — without it `vue-tsc` walks up to the
root `tsconfig.json` (`include: ["**/*"]`) and type-checks the whole monorepo
(10k+ false positives). Every fixture has a `typecheck` script:

```bash
pnpm --filter e2e-fixture-with-pages typecheck   # one fixture
pnpm typecheck:fixtures                            # all fixtures (root script)
```

CI (`.github/workflows/e2e.yml`) **regenerates each fixture from its committed
schemas, fails if the result differs from what is committed** (changed or new
files — `scripts/fixture-drift.mjs`, #3152)**, then type-checks and lints it**
before the Playwright smoke — so a generator template regression (the class of
bug behind #195) turns CI red instead of only surfacing when someone scaffolds a
new app. Keep the committed fixture output in sync: after changing a generator
template, regenerate the fixtures (`cd fixtures/<name> && rm -f layers/*/collections/*/seed.json && crouton config --force` — seed.json is kept under --force since #6017)
and commit the result. A generator PR that changes output is red until the
regenerated fixtures are committed with it.

## How it works

1. **setup** (`auth.setup.ts`) runs first: logs the test user in (registering on
   first run), ensures a team exists, saves `storageState` → `.auth/user.json`
   and the team slug → `.auth/team.json`.
2. **chromium** runs `*.smoke.spec.ts` with that storageState, both reading the
   active fixture's `e2e.manifest.json`:
   - `collection.smoke.spec.ts` — for each collection, checks the list page loads
     and runs a create → see-in-list → delete cycle.
   - `surface.smoke.spec.ts` — for each declared `surface`, visits the route and
     asserts its element/heading renders. Fixtures with no `surfaces` register no
     surface tests (the file is a no-op for them).

### crouton-auth realities the harness depends on
- Login/register happen in a **RouteModal overlay**, not a form page.
  `/auth/login` redirects to `/` and opens the modal (`useAuthModal`).
- **Signup creates no team.** We create one via the better-auth org API
  (`POST /api/auth/organization/create` + `/set-active`), which **requires an
  `Origin` header** (CSRF) — see `ensureTeam()`.
- **Better-auth POSTs require `Content-Type: application/json`** — it rejects a
  bodyless POST with 415. Pass `data: {}` to `page.request.post` so Playwright
  sets the header (this bit `signOut()`; the team helpers already send a body).
- **get-session is cookie-cached** (better-auth `session.cookieCache`, 5-min
  signed cookie), so it can report a *stale* user for up to 5 min after sign-out.
  `getSession()` passes `?disableCookieCache=true` to force a DB read — use it
  (via `isAuthenticated`) whenever a spec needs the *true* post-logout state.
- **Auth specs must run in their own context, not the shared `storageState`.**
  Every spec reuses setup's saved session token; better-auth sign-out destroys
  the *current* session, so logging out (or switching team on) the shared session
  invalidates the token every other spec depends on. `auth.smoke.spec.ts` mints a
  separate session per test via `browser.newContext()` + `loginOrRegister`.
- Generated collections render at `/admin/{teamSlug}/crouton/{collectionKey}`
  (e.g. `mainItems`).

## Adding a new fixture

```bash
# 1. Scaffold (outside tests/!). Pick the packages to exercise.
node packages/crouton-cli/bin/crouton-generate.js init with-i18n --features i18n --noCf
#    add an items collection (copy fixtures/minimal/schemas + crouton.config.js), then:
cd apps/with-i18n && node ../../packages/crouton-cli/bin/crouton-generate.js config

# 2. Relocate + rename
mv apps/with-i18n fixtures/with-i18n
#    set package.json "name": "e2e-fixture-with-i18n"

# 3. Declare what to smoke (incl. `packages` so smart CI selection runs it on the right changes)
cat > fixtures/with-i18n/e2e.manifest.json <<'JSON'
{ "packages": ["crouton-i18n"], "collections": [ { "key": "mainItems", "heading": "Main Items", "create": { "name": "e2e item" } } ] }
JSON

# 4. Register + run
pnpm install
E2E_FIXTURE=with-i18n pnpm test:e2e

# 5. Add it to the CI matrix: append the fixture name to ALL="…" in .github/workflows/e2e.yml
#    (the detect job's candidate list). Without this it runs locally but never in CI.
```

`fixtures/*` is already a workspace glob, so step 4's install picks it up.
**No new test code** — the generic spec covers any fixture via its manifest.

### Smart CI selection (#622)

`e2e.yml` doesn't run every fixture on every change. A `detect` job (mirroring
`deploy-pocs.yml`) computes the matrix from the changed paths + each manifest's `packages`:

- `packages/<pkg>/**` → every fixture whose `packages` lists `<pkg>`; a package no fixture
  covers → `minimal` (baseline boot).
- `fixtures/<name>/**` → that fixture.
- **Universal** (`crouton`, `crouton-core`, `crouton-i18n`, `crouton-cli`, `crouton-auth`,
  `e2e/**`, `pnpm-lock.yaml`, the workflow) → **all** fixtures.
- **Backstops:** push to `main` and the **nightly clock run** (04:00 UTC, the status app's clock) always run the full matrix, so
  selection can never silently hide a regression.

When you add a fixture, set its `packages` (step 3) **and** add it to `ALL` in the workflow
(step 5) — otherwise the detect job never selects it.

### Manifest format
```jsonc
{
  // Feature packages this fixture exercises ON TOP OF the shared base (core/i18n/auth).
  // Drives smart CI selection (#622): a PR touching packages/<pkg> runs only the fixtures
  // whose `packages` list includes <pkg>. Include meaningful transitive deps the fixture
  // actually renders (e.g. with-pages lists crouton-editor, which crouton-pages pulls in).
  // Leave `[]` for a baseline fixture (minimal) — it always runs for uncovered/core changes.
  "packages": ["crouton-pages", "crouton-editor"],
  "collections": [
    {
      "key": "mainItems",          // route segment + registered config key
      "heading": "Main Items",      // visible list heading to assert
      "create": { "name": "e2e item" },  // text field label/name -> value; omit to skip CRUD
      "update": { "name": "renamed" },   // optional edit values; default = first field + " edited"
      "requiredField": "name",           // optional: clear this field to assert validation blocks submit; omit to skip
      "a11y": false                      // optional: opt this list page OUT of the axe-core scan (quarantine; default = scan)
    }
  ],
  // Optional: package-specific UI a generic items CRUD doesn't reach. Omit when a
  // fixture has nothing extra to assert (e.g. minimal). Proves the *package* mounts,
  // not just that the app boots — e.g. with-pages asserts the pages workspace.
  "surfaces": [
    {
      "name": "pages workspace renders",         // test title
      "path": "/admin/{team}/workspace",          // route; {team} -> active team slug
      "click": ["[aria-label='Create Page']"],  // optional: selector (or list, in order) clicked after load, before asserting
      "expect": { "visible": "[id$='-panel-pages-sidebar']" }  // CSS selector that must be visible
      // or: "expect": { "heading": "Workspace" } // a role=heading name (case-insensitive)
      // add "a11y": false inside "expect" to opt this surface OUT of the axe-core scan
    }
  ],
  // Optional: opt the WHOLE fixture out of the axe-core a11y scan (a11y.smoke.spec.ts).
  // Prefer the per-collection / per-surface "a11y": false over this blanket switch.
  // Omit (default) to scan. See "Accessibility scan (axe-core)" below.
  "a11y": false,
  // Optional: a locale-switch check (crouton-i18n). A `surface` can only assert a
  // static element renders; this one *interacts* — flips locale via the
  // user pill's Language submenu and asserts a known UI string changes
  // language, so an i18n regression goes red. Needs ≥2 configured locales
  // (set `locales`/`defaultLocale` in the fixture's crouton.config.js). Omit for
  // single-locale fixtures (i18n.smoke.spec.ts then registers no test).
  "i18n": {
    "path": "/",            // page rendering the switcher + a translated string; {team} substituted
    "switchTo": "NL",        // locale to pick (code; matched against the menu item's native name or code)
    "before": "Your teams",  // a known translated string in the default locale
    "after": "Jouw teams"    // the same string in the target locale
  },
  // Optional: a maps + geocoding check (crouton-maps). Two assertions —
  // (1) the CroutonMapsMap mounts inside the collection's generated create form
  // (offline-safe; always runs), and (2) the /api/maps/geocode proxy forward-
  // geocodes an address. The geocode step hits LIVE public Nominatim, so it
  // skips gracefully when the network is blocked (a CI runner must not go red).
  // Omit for fixtures that don't extend crouton-maps.
  "maps": {
    "collectionKey": "mainVenues",   // collection whose generated form embeds the map
    "heading": "Main Venues",         // that collection's list heading
    "formTab": "Address",             // optional: form tab the map field lives on (UTabs
                                      //   content is lazy; omit if the map is on the first tab)
    "geocode": {
      "query": "Eiffel Tower, Paris, France", // address to forward-geocode
      "near": [2.2945, 48.8584],              // expected [lng, lat]
      "tolerance": 2                           // allowed deviation in degrees (generous)
    }
  },
  // Optional: account-settings overlay check (crouton-auth); omit and
  // account-overlay.smoke.spec.ts registers no tests
  "accountOverlay": {
    "path": "/admin/{team}/crouton/mainItems", // admin page the pill is opened from
    "afterLogin": "/"                          // where /account?tab= lands (the app's afterLogin)
  }
}
```

> Surface selectors should hook something the *package* owns (here, the
> `sidebar-id="pages-sidebar"` crouton-pages sets on `CroutonWorkspaceLayout` —
> Nuxt UI renders the panel DOM id as `<storageKey>-panel-pages-sidebar`, hence
> the ends-with match), so the assertion fails if that package's UI regresses.
> The `i18n` check works the same way: the switcher is crouton-i18n's
> user pill's Language submenu (bottom-left `CroutonUserPill` → "Language" → the locale item) and the
> asserted string is crouton's own `home.*` label, so a broken switcher or stuck
> locale fails it.

## Visual-QA artifacts (#356)

The smoke doesn't just gate green/red — it records what it does, so any PR (a dep
bump, a `packages/` change, a UI tweak) yields **reviewable visual proof**. This is
Playwright-native capture, no custom infra (`use` in `playwright.config.ts`):

- `trace: 'on'` — an interactive step-by-step timeline with a before/after
  **screenshot of every action**, DOM snapshots, network, and **console logs**
  (the console matters most for a component-library bump — silent Vue warnings show
  here). Open with `npx playwright show-trace <trace.zip>` or drag onto
  [trace.playwright.dev](https://trace.playwright.dev).
- `video: 'on'` — a `.webm` clip of the full boot → login → CRUD → surface run,
  watchable like a Loom.
- `screenshot: 'on'` — a final screenshot per test.

In CI the **HTML reporter** bundles all three into one self-contained
`playwright-report/`, uploaded as artifact **`visual-qa-<fixture>` on every run**
(`if: always()`, 14-day retention — see `.github/workflows/e2e.yml`). To review:
PR → Actions run → **Artifacts** → download `visual-qa-<fixture>` → open
`index.html`. (Artifacts download as a zip; they don't render inline in the PR.)

Locally, `pnpm test:e2e` writes the same HTML report to `playwright-report/`
(`npx playwright show-report` to open). Out of scope for now: `toHaveScreenshot()`
pixel-diff baselines (flake-prone, separate follow-up) and screenshotting the live
staging deploys.

## Accessibility scan (axe-core — epic #726 WS2)

`a11y.smoke.spec.ts` runs **`@axe-core/playwright`** against each rendered surface —
the runtime half of the a11y story (the static half is the warn-first eslint-a11y
rules, #727). It's manifest-driven like the other specs: for every `collection`
(its list page) and every declared `surface`, it waits for the page to render, then
runs axe on the **live DOM** and **fails on any critical/serious violation**.

- **Why runtime, not just lint:** axe scans the *actually-rendered* page (generated
  templates and computed ARIA included), so it catches what static lint can't —
  computed roles, focus order, names that only exist after hydration.
- **Lenient by design (start):** only `critical`/`serious` impacts go red
  (`A11Y_BLOCKING_IMPACTS` in `helpers.ts`). `moderate`/`minor` are attached as
  `a11y-advisory` annotations (visible in the HTML report / trace) and `console.log`ged,
  **not** failed — so the gate landed without walling existing fixtures red. Tighten by
  adding `moderate` to that set once the backlog is clear.
- **Theme-owned rules are excluded:** `color-contrast` is **disabled**
  (`A11Y_EXCLUDED_RULES`) — it's determined by the active theme's colour tokens
  (Nuxt UI 4 / crouton-themes), identical across every template, so gating each
  fixture on it would re-fail the same theme-level finding on every PR. Contrast is
  tracked as a theme/Unlighthouse concern (#731), not per-template. Every
  **structural** rule a template controls (names, labels, roles, `image-alt`,
  keyboard) stays a hard fail. The scan is scoped to WCAG 2.0/2.1 A+AA tags so
  best-practice noise (e.g. `region`) doesn't gate either.
- **Opt-out** (to quarantine a known-bad surface while a fix is tracked — leave a
  manifest note pointing at the issue):
  - whole fixture → `"a11y": false` at the manifest root
  - one collection → `"a11y": false` on the collection entry
  - one surface → `"expect": { "a11y": false }` on the surface entry
- **No new fixtures or CI matrix change needed:** the spec is generic and runs under
  the existing `chromium` project (any `*.smoke.spec.ts`), so it covers every fixture
  the matrix already selects; `@axe-core/playwright` is a root devDependency picked up
  by CI's `pnpm install`. Findings show up in the same Playwright HTML report / trace.

## Console guard (#2916)
Every spec imports `test` from `./helpers` (not `@playwright/test`) — exception:
`page-tools.smoke.spec.ts` opens no browser page (it talks to the connector over HTTP),
so it imports `test` from `@playwright/test` (#5945); it adds an auto
fixture that collects console warnings/errors and uncaught page errors, and fails the
test at the end if any match the list in `console-guard.cjs` — today
`[Vue warn]: Failed to resolve component` (a component looked up by name is missing, so
a blank spot renders). The failure names the message and the page URL. Other console
noise never fails. To add a pattern: one line in `CONSOLE_FAIL_PATTERNS` with a reason.
To accept a known warning on one fixture, add `allowConsole: [{ "pattern": "…", "reason": "…" }]`
to its `e2e.manifest.json` (none today). This relies on `nuxt dev` (Vue's warnings are
dev-only) — don't switch the fixtures to a production build. Matcher unit test:
`node --test scripts/lib/console-guard.test.mjs`.

## Gotchas
- **Read the fixture database only through openDb** (helpers.ts / open-db.cjs). The dev
  server writes the same sqlite file (journal mode delete), and a client without timeout
  fails at once with SQLITE_BUSY, which ends an expect.poll (#5789).
- **Module format:** repo root is CommonJS, and Playwright 1.57 transpiles
  config/specs to CJS — use `__dirname`/`join`, **not** `import.meta.url`
  (it forces ESM output → "exports is not defined").
- **Specs can't import test files** (Playwright rule) — shared constants like
  `TEAM_FILE` live in `helpers.ts`, not `auth.setup.ts`.
- **Cold dev-server compile (the big one for CI):** the smoke runs against
  `nuxt dev`, which compiles each route/modal on first hit. CI runners are far
  slower at this than locally — heavy package routes can take minutes — so the
  first-hit assertions use **very generous** timeouts (180s, with a 240s per-test
  budget and a 120s nav/modal cap). Keep them high: a high cap costs nothing when
  a route compiles fast (the assertion resolves as soon as the element appears);
  it only matters on a genuinely slow first compile. Tightening them back to
  ~30-60s is what made the CI smoke flake. (Precompiled `nuxt preview` would dodge
  this, but crouton collection pages currently 500 under production SSR — an
  internal data-fetch loses the auth cookie — so the harness stays on `nuxt dev`.)
- Fixtures are throwaway: `.data/`, `.auth/`, `playwright-report/`,
  `test-results/` are all gitignored.

## Scope / follow-ups
Current: list loads + full CRUD per collection (create → edit → delete, plus an
optional `requiredField` invalid-submit check), plus optional package-specific
`surfaces` (e.g. with-pages asserts the pages workspace mounts). CI wiring runs the matrix
over `fixtures/*` (see `.github/workflows/e2e.yml`). `with-bookings` is the
domain-package example: it boots a heavy package (locations/settings/slots) and
asserts the bookings admin UI via `surfaces`. Adding such a fixture is also how the
harness caught a real crouton-cli scaffolder bug (#172) — generators that emit
broken code get caught at boot.
