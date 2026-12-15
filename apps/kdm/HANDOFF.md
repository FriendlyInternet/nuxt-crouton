# kdm — handoff

Kasper Demeulemeester's site, moved onto crouton so he can fill and change his pages
himself (through Claude), with no hand-written site code.

- Epic: https://github.com/FriendlyInternet/nuxt-crouton/issues/4125
- This step: https://github.com/FriendlyInternet/nuxt-crouton/issues/4526 (empty site, team `kdm`, plain look from settings only)
- Staging (PR previews): https://kdm.pmcp.dev — production: https://kdm.friendlyinter.net (not deployed yet, epic step 3)

## Decisions that still apply (from the epic)

- **18 Nov** — the site lives in `pocs/` (POC stage: safe-to-fail, preview deploys only).
- **15 Dec** — moved to apps/kdm for the production launch (#5284).
- **19 Nov** — normal crouton team routing (`/kdm/<page>`), no hand-written routes. A page's
  title is the first `h1` of its body. Pages are filled through Claude.
- **24 Nov** — option C: the look comes from settings and CSS only. No `app/pages`,
  `app/layouts`, `server/middleware` or `routingMode`; no edit pencil on the public page.
- **25 Nov** — fresh start from main; the first attempt's branch is archived
  (`archive/epic/4125--v1-move-kasper-s-site-kdm-onto-crouton-so`).

## What the CLI wrote

One command from the repo root (dry run first, then the real run):

```
node packages/crouton-cli/bin/crouton-generate.js init kdm --site --poc --domain pmcp.dev --features pages,assets,editor -d sqlite
```

It wrote the app (features core, editor, pages, assets, layout), the first migration,
the staging-only route `kdm.pmcp.dev`, one locale (`en`) with `hideLocaleInUrl`, empty
`appDomains`, team switcher/creation/management off, passkeys off, and the guarded
`postinstall` (`nuxt prepare 2>/dev/null || true`). `pnpm-lock.yaml` got the new importer
from `pnpm install --lockfile-only` (a full `pnpm install --no-frozen-lockfile` re-resolved
TypeScript peers across the whole lockfile, so it was redone lockfile-only).

## Fixed by hand

- `nuxt.config.ts` — `defaultTeamSlug: 'test1'` → `'kdm'`, and the comment above it (the
  CLI's copy said the team is `test1`). Added `colorMode` light only, `storageKey: 'kdm-color-mode'`.
- `deploy.config.json` — added `"reviewTeam": "kdm"`, so every preview seeds team `kdm` and
  signs the review login in there (`scripts/review-team.mjs`).
- `app/assets/css/main.css` — Kasper's look, aimed only at crouton-pages' own public page
  (`.page-view`, used only by `PublicPage.vue`, so admin screens are unaffected): 56rem
  column, monospace, 65ch text width, 3rem top margin, the title `h1` with 5rem below it.
- `.github/labels.yml` — `app:kdm` (was `poc:kdm` until #5284).
- `package.json` — `cf:staging` / `cf:deploy` switched to `scripts/deploy-order.mjs`
  (database changes before the new code goes live), copied from `pocs/pins`; the CLI still
  writes the old order (`scripts/deploy-order.test.mjs` T9/T14 refuse it).
- `package.json` — `test` script is `vitest run --passWithNoTests`, so `pnpm test` stays
  green on a POC that has no unit tests of its own.
- `scripts/review-team.test.mjs` — its whole-repo check expected every app on team `test1`;
  it now expects each app's own `reviewTeam` (default `test1`), since kdm is the first app
  that names its own.
- The CLI writes one first migration that creates every table. Two whole-repo migration
  checks were written for older apps' upgrade histories and refused that shape for kdm.
  Owner picked option A on #4526 (25 Nov 13:40): a brand-new app's first migration may
  create everything at once.
  - `scripts/team-roles-migrations.test.mjs` — organizationRole no longer has to sit in a
    migration of its own when an app's first migration creates it together with `member`
    (`orgRoleProblem`); a later migration that adds it with other tables is still refused.
  - `scripts/verify-existing-users-migration.test.mjs` — an app whose first migration
    creates `user` has no older users to mark verified, so it needs no such step or list entry.
- `packages/crouton-pages/test/public-routes-corpus.test.ts` — skips apps that switch
  `hideLocaleInUrl` on (owner yes, 25 Nov 13:40).

## Check cases (run 25 Nov, locally on `pnpm preview kdm`; re-run on the PR #4549 preview — same results)

| Case | Result | Tool |
|---|---|---|
| Settings-and-CSS-only rule, team kdm twice, guarded postinstall, light mode, one locale, label | pass (13/13) | `node apps/kdm/scripts/check-scaffold.mjs` |
| Review team resolves to `kdm` | pass | `node scripts/review-team.mjs apps/kdm` |
| 1 `/kdm/welcome` → 404 (demo page kept out of team kdm, #4559) | open — run on the PR preview | `check-public-routes.mjs` |
| 2 `/kdm/does-not-exist-4526` → 404 | pass | `check-public-routes.mjs` |
| 3 `/test1/welcome` → 404 | pass | `check-public-routes.mjs` |
| 4 `/` → 200, crouton start page | pass | `check-public-routes.mjs` |
| 5 signed out, `/auth/login` → ends on `/` with the sign-in form | pass | `check-browser-cases.mjs --case 5` (Playwright) |
| 6 review login lands in team `kdm` | pass | `check-browser-cases.mjs --case 6` (Playwright) |
| 6 `/admin/kdm/workspace` shows the Pages admin without "Welkom" | open — run on the PR preview | `check-browser-cases.mjs --case 6` (Playwright) |
| 6 the demo page opens in the editor **with its text** | **not run — no pages until step 4; still waits on [#4436](https://github.com/FriendlyInternet/nuxt-crouton/issues/4436)** | `check-browser-cases.mjs --case 6` (Playwright) |
| Kasper's look matches https://kasperdemeulemeester.be/t-i-c/ | manual, open | a person, side by side |

Run them again on the PR preview:

```
node apps/kdm/scripts/check-public-routes.mjs https://kdm-pr<N>.cloudflare-e53.workers.dev
REVIEW_SEED_SECRET=… node apps/kdm/scripts/check-browser-cases.mjs https://kdm-pr<N>.cloudflare-e53.workers.dev --key pr<N>
```

On staging (the review login's key is `main` there):

```
node apps/kdm/scripts/check-public-routes.mjs https://kdm.pmcp.dev
REVIEW_SEED_SECRET=… node apps/kdm/scripts/check-browser-cases.mjs https://kdm.pmcp.dev --key main
```

## Demo page kept out (#4559)

Why the demo page is gone: the staging seed still runs on every deploy (it keeps the `kdm`
team and the review login on their fixed ids), but migration
`server/db/migrations/sqlite/0001_kdm_no_demo_page.sql` deletes seed-owned pages and adds two
triggers that drop any later seed write to `pages_pages` (`owner = 'seed'`). Pages made in the
admin or through Claude carry a real owner and are not affected. Temporary: remove the
migration once crouton-seed can skip a single provider.

## Connect Claude (#4493)

Claude edits Kasper's pages through the same page tools velo has (`croutonMcpToolkit:
{ enabled: true, genericTools: false, pages: true }` — page tools only, no generic
collection or token tools). Claude signs in, no key (`croutonAuth.mcpOAuth: true`).

1. In the Claude app: Settings → Connectors → **Add custom connector**.
2. Paste `<preview origin>/mcp` (for example `https://kdm.pmcp.dev/mcp`, or the PR preview's address).
3. Claude opens the kdm sign-in page; sign in with `kdm@maartenlauwaert.eu` (sign up first on
   `https://kdm.pmcp.dev/auth/login` and confirm the mail, see [Site admin account](#site-admin-account-4596))
   and allow access.
4. Ask Claude to list the pages of team `kdm` (empty until you fill them, below). With a page
   open in the editor, a change Claude makes shows up live (live sync: `"collab": true` in
   `deploy.config.json` deploys the sync worker).

What changed for this (#4493): `@fyit/crouton-collab` + `@fyit/crouton-mcp-toolkit` added
(package.json, `extends`, `layerPackages` incl. `@fyit/crouton-auth`), the two settings above,
`global_fetch_strictly_public` in `wrangler.jsonc` (so the app can reach the sync worker), and
the deploy smoke reads for `/mcp` (401), `/mcp/pages` (404), both `/.well-known/oauth-*`,
`/api/auth/oauth2/get-consents` and the collab token. **No new migration:** the CLI's first
migration (`0000_*`) already creates the sign-in tables (`jwks`, `oauth*`), so
`pnpm db:generate` reports "No schema changes".

| Case (#4493) | Result (25 Nov, local `pnpm preview kdm`) | Tool |
|---|---|---|
| T6 config: page tools only, sign-in on, collab, flag, smoke reads, sign-in tables migrated | pass (8/8) | `pnpm --filter kdm exec vitest run tests/mcp-config.test.ts` |
| T7 `/mcp` no token and `Bearer x` → 401 with `WWW-Authenticate`; protected-resource names `<origin>/mcp` | pass | `check-public-routes.mjs` cases 7a–7c |
| T8 signed in, `/api/auth/oauth2/get-consents` → 200 | pass | `check-browser-cases.mjs --case 8` (no browser needed) |
| T9 Claude connects and edits a page live | manual, open | a person with a Claude account |

## Fill Kasper's pages (step 4)

Claude makes Kasper's 6 pages with the `create_page` tool (#4193). You then do 4 things by hand.

### 1. Connect Claude

Follow [Connect Claude (#4493)](#connect-claude-4493) above: connector address
`https://kdm.pmcp.dev/mcp`. Sign up or sign in on `https://kdm.pmcp.dev/auth/login` with
`kdm@maartenlauwaert.eu`, then connect Claude with that account.

### 2. Paste this message into Claude

Only 6 of the 8 files in `pmcp/kdm/content/` are used. `test.md` is a test file. The two album
files are the same list; the short-named `a-list-of-albums-you-can-borrow.md` has 6 more albums
(Vetiver, Josh Rouse, The War on Drugs, Cal Smith, Eric Satie, Charley Patton), so it is the longer
body and the one we keep (epic decision "keep the longer one"). The long-named file only adds an
empty `Jason Isbell -` line. Its old address is forwarded in step 3.4 below.

```text
Please make Kasper's website pages on team "kdm" with the create_page tool.

Read these 6 files from the public GitHub repo pmcp/kdm, folder content/:
- content/home.md
- content/t-i-c.md
- content/organigram.md
- content/new-now-how.md
- content/een-tekst-voor-shelter-van-renee-lorie.md
- content/a-list-of-albums-you-can-borrow.md
Do NOT use content/test.md or the long-named album file
(a-list-of-albums-listened-to-by-kasper-demeulemeester-...md).

Call create_page once per file, with exactly these fields:
- team: "kdm"
- locale: "en"
- slug: the file name without .md (home, t-i-c, organigram, new-now-how,
  een-tekst-voor-shelter-van-renee-lorie, a-list-of-albums-you-can-borrow)
- title: the title from the file's frontmatter
- showInNavigation: false
- config: { "hideAuthControls": true }
- blocks: the page body as TipTap block nodes (see below)
Do NOT send status, publishedAt, parentId or order. Pages are created as drafts;
the tool refuses status and publishedAt.

Blocks:
- The first block of every page is a level-1 heading with the title text:
  { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "<title>" }] }
- Drop the frontmatter.
- Convert the markdown to TipTap nodes: paragraph; heading (### becomes level 3);
  bulletList / orderedList > listItem > paragraph (keep the nesting); hardBreak for a
  line break inside a paragraph; text marks bold, italic and link (attrs.href,
  mailto: links too).
- Keep the text exactly as it is, including the capitals and the mixed Dutch and
  English. Turn tab characters into a single space.

In home.md, rewrite every link to Kasper's T I C page as /kdm/t-i-c: both the short link [T I C ](/t-i-c/) (home.md line 143) and the full address https://kasperdemeulemeester.be/t-i-c/ (lines 88, 96, 103, 112, 127).
Do NOT change links to jakobvandenbroucke.be (another site, even though its path is also /t-i-c/). Leave every other link as it is.

In t-i-c.md there are three kinds of image line:
1. The 2 real images. Put a paragraph in their place:
   - where the first image is (line 5):
     [PHOTO 1 — upload whatsapp-image-nov-8-2024-1-.jpeg here: "T I C fields of flowers"]
   - where the second image is (line 22):
     [PHOTO 2 — upload whatsapp-image-nov-8-2024.jpeg here]
2. The 8 titled image lines with no file, like ![TITLE]( "caption") (lines 64-86).
   Keep each one as a plain visible paragraph, in the same place under its
   "UITGAVE n" / "VADEMECUM DISSEMINATIE" heading, written as TITLE — caption
   (the text once when title and caption are the same). These are the 8 paragraphs:
   HOW NOW PART 1 — How Now, featuring the && enentity.
   ENTITIJD COVERS — Rubbings of Jes Geys's school building form the texture of the cover.
   PUBLICATION DISPLAY — Displayed at Watou / Whathow, 2024
   DE DERDE FASE VIER KLEUREN COVERS — Vierkleuren
   DE DERDE FASE BINNENWERK — Losse A4's
   DISSEMINATIE COVER
   afdeling Moortebeek
   Informatie over Informatie Cover
3. The truly empty ![]() lines (9 of them, lines 26-58). Drop only these.
   Do not drop anything else.

When all 6 calls are done, list the 6 returned pageIds with their slugs.
```

If Claude can't open GitHub, paste each file's text into the chat after the message.

### 3. By hand afterwards, in this order

1. **Make Home the home page.** In `/admin/kdm/workspace`, click the button with the up-and-down
   arrows next to the "Drafts" switch (its label is "Reorder pages"). **Turn reorder mode on
   first:** outside it, a drag saves straight away. Then **drag Home down one place, then drag it
   back to the top, then click "Publish" in the bar at the bottom.** If Home is already last, just
   drag it to the top. The bar should say "5 changes" before you click.
   ⚠️ This "Publish" button only saves the page order. It does not publish any page.
   Why the detour: all 6 pages start at order 0, so the list breaks the tie by page id
   (`crouton-pages` `Workspace/Sidebar.vue:95`) and the home page (the first published root page
   by order, `fetchHomepage` in `server/api/teams/[id]/pages/[...slug].get.ts`) is otherwise left
   to chance. The down-then-up drag makes `applyLocalMove` (`useReorderMode.ts`) give Home order 0
   and the other five 1–5.
2. **Publish each of the 6 pages** in `/admin/kdm/workspace`: click the page, open the status menu
   at the left of the editor's top bar (it shows "Draft" with a pencil icon), pick **"Published"**,
   then click **"Save"** (the floppy-disk button at the right; on a narrow screen it's icon-only).
3. **Upload the 2 photos** into the T I C page in the editor, in place of the `[PHOTO 1 …]` /
   `[PHOTO 2 …]` lines, then delete those lines. Give photo 1 the caption "T I C fields of flowers"
   if the image block offers one. Leave the 8 caption paragraphs under the UITGAVE headings alone:
   they stay as text.
4. **Add the album forward** in `/admin/kdm/team/redirects` ("Redirects"):
   From Path `/a-list-of-albums-listened-to-by-kasper-demeulemeester-not-making-use-of-a-computer-or-smartphone-all-of-which-can-be-borrowed-on-simple-request`,
   To Path `/a-list-of-albums-you-can-borrow`, Status Code `301`, Active on.
   Write From Path without `/kdm`: the redirect check strips the team prefix and puts it back on
   the target, so the same row works on kdm.pmcp.dev and on Kasper's own domain later.

**Check:**
- `/kdm/` shows "The Estate of Kasper Demeulemeester" with no menu.
- `/kdm/t-i-c` opens (also from the T I C links on Home).
- `/kdm/t-i-c` shows "HOW NOW PART 1 — How Now, featuring the && enentity." under "UITGAVE 4: HOW NOW".
- The long album address forwards to `/kdm/a-list-of-albums-you-can-borrow`.

## Known package gaps

- **The seeded demo page opens with an empty editor body** — not passed, waits on
  [#4436](https://github.com/FriendlyInternet/nuxt-crouton/issues/4436) (fix in PR #4465).
  crouton-pages seeds the page as one `richTextBlock`; the public page renders it, but the
  editor has no node for that block type and drops it. Re-check case 6 once #4465 reaches
  this branch: the script then prints `case 6 (editor body): PASS`.

## Site admin account (#4596)

The rule: each site's admin address is `<site>@maartenlauwaert.eu`. For kdm that is
`kdm@maartenlauwaert.eu`. Whoever signs up with it (and confirms the mail) is team **admin** of
`kdm`, so `/admin/kdm/workspace` and Claude's page tools work for them. Every other new account
stays a plain member and gets Access denied on the admin.

- **How:** migration `server/db/migrations/sqlite/0002_kdm_site_admin.sql` adds a trigger: when
  the default-team join adds the address to team `kdm` as `member`, it becomes `admin`. It never
  lowers or removes an `owner`/`admin` row and never touches the review login.
- **An account that already existed:** the migration removes its plain-member row in `kdm` and
  signs out its sessions and Claude connections. The next confirmed sign-in re-adds the row as admin.
- **Taking over the address if it already had an account:** sign-up shows the same "check your
  e-mail" screen but no mail comes. Then use Forgot password with the address: the reset mail only
  reaches the mailbox, it sets your password and signs every other session out. Then sign in: you
  get a confirmation mail; click it and you're in.
- **E-mail is on** (`@fyit/crouton-email` in package.json, `extends`, `layerPackages`): sender
  `noreply@messages.friendlyinter.net`, brand "Kasper Demeulemeester". The deploy pushes the
  `RESEND_API_KEY` repo secret to the Worker as `NUXT_EMAIL_RESEND_API_KEY`.
- Accounts already on staging, other than the review login, must confirm their address before
  they can sign in again (no verify-existing-users migration; fine for staging).
- **Known gap (accepted for staging):** an existing database migrates a few seconds before the
  new Worker goes live (`scripts/deploy-order.mjs`, migrate-first). Someone signing in as the
  address in exactly that window, on the old Worker without mail confirmation, would get admin.

| Case (#4596) | Result | Tool |
|---|---|---|
| T1 owner address (any case) joining kdm becomes admin | pass | `pnpm --filter kdm exec vitest run tests/site-admin.test.ts` |
| T2 another address in kdm, and the owner address in another team, stay member | pass | same |
| T3 existing owner/admin rows for the address are not lowered or removed | pass | same |
| T4 review login keeps its owner row and session | pass | same |
| T5 pre-existing account: row removed, sessions/tokens gone, re-join becomes admin | pass | same |
| T6 crouton-email on (extends, brand, sender, dependency, layerPackages) | pass | `pnpm --filter kdm exec vitest run tests/email-config.test.ts` |
| T7 PR preview: signing up with a fresh address asks to confirm by mail | manual, open | deployed preview + a real inbox |
| T8 PR preview: `kdm@maartenlauwaert.eu` confirmed → `/admin/kdm/workspace`; another address → Access denied; Claude lists/creates pages | manual, open | the owner (mailbox + Claude account) |

## Notes for the next step

- The client's own domain (kasperdemeulemeester.be) is connected to team kdm on production at
  launch (epic #4125, last step). Staging only ever serves kdm.pmcp.dev (#4569).
- The admin sidebar shows the team's display name as "Test 1" (it comes from the seed); the
  address is `kdm`. It never shows on the public page.
- The sign-in button is crouton-auth's round button, bottom-left of the public page.
- The page title `h1` renders at body size in the monospace look — compare with Kasper's
  site during the manual look check.
- Locally, `pnpm preview kdm` on a brand-new database tried to seed before the dev server
  had migrated it; re-running `pnpm --filter kdm exec crouton-seed --db kdm-db --team kdm`
  and `scripts/seed-review-login.mjs` once the server was up fixed it. (Seen again 25 Nov,
  #4493: the review login got HTTP 503; re-running `seed-review-login.mjs` fixed it.)
- Locally, `/mcp` and `/.well-known/oauth-*` answer 500 unless `BETTER_AUTH_SECRET` is set
  for `pnpm preview kdm` (deploys set it).
