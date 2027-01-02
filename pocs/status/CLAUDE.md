# status

Owner-only status app (magic-link sign-in, no passwords/passkeys).

Data: one collection, `cards` (layer `inbox`, table `inbox_cards`), on the seeded team `test1`
(one-team mode); its `seed.json` is kept at `rows: []` on purpose so no sample cards reach status.pmcp.dev.
The `state: 'waiting'` form default in `useInboxCards.ts` is a hand-edit (the generator ignores
`meta.default` for string fields) — keep it when regenerating.

Cards are filled by `runCardsSync` (`server/utils/cards-sync-run.ts`), run by `POST /api/cards/sync` (owner-only, the
map page `/` and the inbox page `/inbox` on load, #6028) and by the clock at :00 and :30 UTC, and on any 10-minute tick after a GitHub webhook marked a change (`POST /api/github/webhook`, below) (`server/utils/cards-sync-clock.ts`; owner =
`NUXT_STATUS_OWNER_EMAIL`, team `test1`; both share the 60 s throttle key `cards-sync:last:<team>`): it reads GitHub live,
upserts one card per waiting ask under the owner's team, never changes a card answered from the inbox, and leaves an
item's cards untouched when its GitHub read fails. A failed card save never stops the others or answers 500: the sync
answers 200 with `error` (how many saves failed and the first message), and the inbox shows it as "Refreshed with
problems". Rules live in `server/utils/cards-sync-core.ts` (copies of `scripts/`
logic — keep in step).
Every run that reaches `runCardsSync` (not a throttled one) ends by writing KV `cards-sync:finished:<team>` =
`{ at, ok, problems, lastOkAt }` (#5736; `ok` = no throw and at least one list read; a failed KV write is only logged;
type, key and the 40-min `READ_FRESH_MS` in `shared/read-at.ts`), then stores the Changes list copy in KV
`status-changelog:<team>` = `{ rows, readAt }` (#6124; `writeChangelog`, `server/utils/changelog-write.ts`; 1–3 fresh
GitHub reads; handed to `waitUntil` by `POST /api/cards/sync`, awaited by the clock; a failure there never changes the
sync's result or its read-time record), and beside it the Clock list copy in KV `status-clock:<team>` = `{ rows, readAt }`
(#6132; `writeClock`, `server/utils/clock-write.ts`; 22 fresh GitHub reads, + 1–3 unfiltered run-list reads
(`runs?per_page=100`) for a row in doubt (missed, or older than the stored row), +2 per cancelled clock run that started no
job; runs beside `writeChangelog` in one promise), then the Apps copy (KV `status-apps:<team>`, `writeApps`,
`server/utils/apps-write.ts`, #6148; ~14 fresh reads: git tree + configs, open PRs + their comments) and after it the
To-test copy (KV `status-totest:<team>`, `writeToTest`, 1 closed-PR read + comments/files of merged PRs with a How-to-test
section; staging address from the Apps copy), in the same promise; `GET /api/status/apps` and `/totest` read only these
copies (`asksOwner` stays live from the inbox), while `GET /api/status/login/[app]` still reads GitHub live. A malformed
or empty config only hides that app: the read stays ok and names the file in `readAt.problems` (`loadLiveApps`'
`problems`, apart from a failed request's `error`). All copies use one shape and one next-copy rule (`StoredCopy` /
`nextCopy`, `server/utils/stored-copy.ts`; a good read may carry `problems` and stays ok). Each clock row is judged at the moment of the read, never when the list is
opened; the inbox-check row is built live by the endpoint. `GET /api/status/board` returns it as `readAt`, and the
owner-only `GET /api/cards/read-at` returns it as `data`. `ReadAt.vue` (rule: `readAtLine` in `app/utils/read-at.ts`)
shows it at the top of the inbox and the Pipeline tab: a warning when nothing was read or the last good read is > 40 min
old, otherwise 'GitHub read at HH:mm · N minutes ago' (Europe/Brussels), with '· with problems' when some read failed.
A review card on a PR that changes `packages/<name>/` carries `payload.packages = [{ name, why, approval }]` (why = the
closed issue's 👤 For humans section — for an `epic/<n>-…` PR, the epic issue's —, approval = its `Packages-approved:` line); the card shows one ⚠️ line per package
(`app/utils/package-lines.ts`, `app/components/cards/Packages.vue`).
Every PR review card whose file list was read also carries `payload.changes = { files, added, removed, top }` (top = the
3 largest files, ties by name); the card shows one muted "N files · +A −R · …" line with a "See the code changes" link
(`app/utils/change-line.ts`, `app/components/cards/Changes.vue`).
A delivery card for an epic whose merged `Epic #N:` PR into main was found carries the same `payload.changes` plus `pr`
and `prCount` (newest merged PR by `merged_at`; the line links that PR's Files tab and says "newest of N PRs into main"
when N > 1, #4501). A failed search or file read leaves the card unchanged for that sync.
A card whose ticket is claimed by a chat (#4019) — directly, or via its parent epic up to 3 hops; a PR card uses its
`Closes #N` issue, or for an `epic/<n>-…` PR the number in its branch name — carries `payload.claim = { chat, name }` and shows a `run by: <color>` badge (the claim's name when it is one of the 20 chat colors, a copy of `COLORS` in `scripts/lib/chat-color.mjs` — keep in step), else `run by: <chat>`; every other card shows `run by: nobody` (#4687)
(`server/utils/claim-core.ts`, a copy of `activeClaim` from `scripts/lib/chat-claim.mjs` — keep in step;
`app/utils/claim-badge.ts`). Only open `claimed`-labelled issues are read; a failed claim read keeps each card's stored claim.

Ready cards (#5007): two `review` cards for work that only waits for the owner's ok, after the other PR rules. Both need
an open, non-draft PR into `main` from a branch in this repo, no merge conflict (`mergeable_state` from `GET /pulls/{n}`;
`dirty` stops the card, `blocked` is normal; null / `unknown` = not computed yet: no new card, a stored one stays, no
error, read again next sync) and no comment the owner typed since the newest counted commit. Finished
ticket: a `work-<n>` PR by a pipeline bot, build review go on the head, `CI Gate` + `E2E Gate` green and finished, no
other finished check red (`Merge decision` ignored, superseded runs dropped), not only `pocs/` files (old name of a move
counts); ask "The build review said go. Reply ok and it goes to main.". Finished epic: an `epic/<n>-…` PR by a pipeline
bot or the owner with `CI Gate` + `E2E Gate` green; ask "This epic is ready for main. Reply ok and all of it goes live on
staging."; the card lists up to 5 tickets from the PR body's `**Children (N):**` list, then "and N more"
(`payload.children`, `app/utils/children-line.ts`, `app/components/cards/Children.vue`). Key `ready:<sha>`. A stale
`ready:` card whose ask returns goes back to waiting; every other stale card stays stale. A failed checks/merge-state read
skips the PR for that sync.

Sign-off card (#6029): a held draft's "Look at the preview" card waits for the `<!-- held-draft-ready:<head sha> -->`
note by a pipeline bot; key `look:<head sha>`, askedAt = the note's time, so each new note is a new card.

Stuck cards (#3880): also `issue` link cards (a `Stuck` badge, no buttons), `payload.stuck` =
`quiet` (an open `work-this`/`delegate`/`delegate-pi` ticket — not an epic, not `status:blocked`/`traffic:waiting`,
no open `Closes #n` PR labelled `status:needs-merge` — with no activity and no `Closes #n` PR updated for 3 h;
key `quiet:<updated_at>`), `draft` (a `nuxt-harness[bot]` draft PR untouched for 1 h that is not a sign-off hold,
not `status:needs-merge`, and whose issue is not blocked; also a held sign-off draft untouched for 1 h with no "Ready for your ok" note on its head and no owner verdict since the newest counted commit, even when its issue is blocked (title "is not ready for your ok yet", #6029); key `draft:<head sha>:<updated_at>`, so a touch then a new silence makes a new card; its issue gets no quiet card)
(an `epic-sync` rule existed until #5885; an epic's clash with main makes no card — the pipeline solves it).
The sync response adds `stuck: { quiet, draft }` — stuck cards waiting after the sync.

Answering a card: `POST /api/cards/[cardId]/answer` posts the reply via `postReply` with `since = askedAt`,
and refuses every answer unless `GET /api/cards/token-account` reports `pmcp` (the pipeline acts only on the
owner's own comments). The param is `cardId`, never `id` — crouton reads `id` as the team.
It answers `review` cards (`ok`/`not-ok`) and `delivery` cards (`works` → posts `ok`, `not-ok` → `not ok: <note>`).
A `quiz` card takes `{ answer: '1B 2A 3C' }` instead of a verdict: one A/B/C/? per statement, checked with a copy of
`parseAnswers` from `scripts/owner-quiz.mjs` (`app/utils/quiz-core.ts`, keep in step); it never posts `ok`.
The quiz card is `app/components/cards/QuizCard.vue`; a quiz with no readable `payload.questions` stays a placeholder.
The delivery card (`app/components/cards/Delivery.vue`, rules in `app/utils/delivery-core.ts`) opens the app
signed in via `loginHrefFor` → `/api/status/login/<payload.app>`; no `payload.app` → only the epic link.
It also prints `payload.what` (the first line of the epic's "For humans" text, ≤280 chars, set by `whatChanged` in `server/utils/cards-sync-core.ts`; no key when the epic has none) as "What changed", and `payload.steps` as a numbered "How to check" list, both as plain text and only when present (`deliveryText`, #5816).

Pages: `/` is the map, the first screen (#6028, `pages/index.vue`; below); `/map` redirects to `/` (exact-path `routeRules` in `nuxt.config.ts`).
`/inbox` is the inbox, under More (Waiting for you: waiting cards, newest first; list/answer rules in `app/utils/inbox-core.ts`;
each card is drawn by `app/components/cards/Card.vue` (picks the view's component) and answered through `cardSendFor` in
`app/utils/card-answers.ts`, #5880 — a card is drawn and answered by the same code wherever it is shown; whoever shows it
owns the list of cards, an answered card leaves that list, a failed answer leaves it in);
`/apps` is the five-tab page (Apps, Decisions, Changelog, Clock, Pipeline; the list is `APPS_TABS` in `app/utils/apps-tabs.ts`). The selected tab lives only in the address, `/apps?tab=<slot>` (#6040: `tabFromQuery` reads it, anything unknown is Apps; selecting a tab replaces the address via `tabQuery`, so reload keeps it and back leaves the page in one step);
`/more` lists every screen not in the bar, one line each (#6040, `UPageList` + `UPageFeature`: icon, name, grey sentence), from `MORE_LINES` in `app/utils/more-lines.ts`: Inbox (`/inbox`), then one line per `APPS_TABS` tab (`/apps`, `/apps?tab=decisions|changelog|clock|pipeline`), then Claude connections (`/connections`). A tab added to `APPS_TABS` shows up on More by itself; `tests/more-lines.test.ts` checks every top-level page has a line.
The GitHub notes on top of the map and the inbox are one component, `components/GithubNotes.vue` (#6028): the `ReadAt` line, then the GitHub-limit banner; it reads `/api/cards/read-at` and `/api/status/gh-wait` (pure `readGithubNotes`, `app/utils/github-notes.ts`; a failed read keeps the last value) on mount and whenever its `tick` prop changes. Each page keeps its one 30 s timer and bumps `tick` on every visible re-read and when its own GitHub read settled.
`/connections` lists Claude connections (address to paste, Revoke); `/auth/login` only forwards a connect request to `/signin`.
The bottom bar (#5961, `components/AppBar.vue`: Map `/`, More `/more` since #6028; which entry is marked is `barEntryFor` in `app/utils/app-bar.ts`: `/` and `/map` mark Map, `/inbox`, `/apps` and `/connections` mark More) lives only in the named layout `layouts/with-bar.vue`. Every signed-in page declares `layout: 'with-bar'` in its `definePageMeta` (`signin.vue` and `auth/` keep `layout: false`); `tests/app-bar-rule.test.ts` enforces it. The bar has no z-index on purpose (pop-ups and the feedback glasses stay on top; it keeps `pe-16` free for the glasses); page content with its own z-index gets `isolate` on its row (`ClockTab.vue`).
The Changelog tags each merged PR from its linked issue's `app:`/`poc:`/`pkg:` label (one issue search in `writeChangelog` (`server/utils/changelog-write.ts`); `GET /api/status/changelog` reads only the KV copy and never GitHub — before the first write it answers `data: null, readAt: null` with 'Not read yet. The list fills in at the next read of GitHub.'; rules in `server/utils/changelog-core.ts`; bookkeeping labels never decide a tag), groups rows by Brussels day and hides chores behind "Show chores".

Every GitHub read through `ghFetch` (`server/utils/github.ts`) carries `fetchedAt`, the time GitHub was really asked. A cached answer (cache `status-gh-2`, 5 min) keeps its first time, and `fresh: true` is now. Reads made with a request are noted on `event.context.ghReads`. `ghReadAt(event, error)` (pure rule `readAtFromReads` in `github-core.ts`) turns them into a `ReadAtRecord` whose `at` is the oldest ok read, or `ok: false` when none succeeded. The decisions endpoint sends it as `readAt`; changelog, clock, apps and totest send their stored copy's `readAt` (when the copy was made). `decisions` answers `data: null` instead of a 502 when both epic lists fail, and `apps` puts the inbox database error in `inboxError`, keeping `error` for GitHub only.
Where the line shows (#5782): `ReadAt.vue` is the first child of every dashboard tab (Apps, Decisions, Changelog, Clock, Pipeline), above filters and the loading line; nothing while the first load is pending. Decisions, Changelog and Clock show their own endpoint's `readAt`. The Apps tab shows the apps and totest records joined by `olderReadAt` (`app/utils/read-at.ts`): both ok → the older one, problems joined; one failed with an earlier good read (`lastOkAt`) → not ok, the later `at`, `lastOkAt` = the oldest of the failed ones' `lastOkAt` and the ok one's `at` (#6148); one failed that was never read ok → still ok, its text (or "to test could not be read") as problems; both failed and never read ok → the warning. These tabs no longer pass `:error` to `LoadState` (the line carries it); the Apps tab keeps an alert for `inboxError` only.
Re-read on return (#5782): `pages/apps.vue` keeps per endpoint `loadedAt`, the client time its last load finished (`loadFinishedAt`, set in `onMounted` for data that came with the page and on each `status` change; never reset to null). Selecting a tab, or the page becoming visible again, re-reads that tab via its `useFetch` `refresh` when `tabRereadDue` says so: 5 min (`TAB_REREAD_MS`) after `loadedAt`, visible and not pending; no known time → no re-read. The Apps tab re-reads both apps and totest. No timer.

## Connector for Claude

Claude connects at `<origin>/mcp` (#4715): `@fyit/crouton-mcp-toolkit` with `appTools: { dir: 'mcp-status', scope: 'status' }`
and `croutonAuth.mcpOAuth: true`, `mcpScopes: ['status']` (no generic tools). The handler is `server/mcp-status/index.ts`
(`defineSignedInMcpHandler('status', …)`); four tools: `check_connection` (`tools/check-connection.ts`, reads nothing) and `read_console_logs`
(`tools/read-console-logs.ts`, #4764/#5341: a PR preview's or staging's browser-console entries (`pr` or `staging: true`, optional `session` = one visit, which looks back 7 days by default), newest first, `limit` default 50 / max 200
plus `more`; same read as `GET /api/status/logs`, shared in `server/utils/cf-logs-read.ts`), and (#5652) `ask_for_work` /
`start_work` (`tools/ask-for-work.ts`, `tools/start-work.ts`; rules in the pure `server/utils/ask-work-core.ts`, GitHub
as the owner's `GITHUB_TOKEN`, repo = `runtimeConfig.githubRepo`). `ask_for_work { kind: block|site|other, app?, title,
description, blockId?, sight?, createAnyway? }` refuses before any GitHub call: title outside 10–140 or description outside 20–4000
characters, an e-mail address, `<!--`, a `Packages-approved:` line (any case, leading spaces), an `app` not matching
`^[a-z0-9][a-z0-9-]{0,39}$`. For `kind: block` (#5698), `app`, `blockId` (`^[a-z][a-z0-9-]{1,39}$`) and `sight` (10–200
characters, one line: no `\n`/`\r`/`\u2028`/`\u2029`; same e-mail/`<!--`/`Packages-approved:` rules) are required, and the app
must be a site with a block preview (`siteFor` in `server/utils/app-urls.ts`: has `deploy.config.json` and depends on
`@fyit/crouton-pages`; folder and review team come from `app-urls.generated.json`, team per `scripts/review-team.mjs`),
else "<app> cannot show a block preview; sites that can: …"; other kinds refuse `blockId`/`sight` (checked first).
For `kind: site` (#5842), `app` is required and is the NEW site's name (`^[a-z][a-z0-9-]{0,38}[a-z0-9]$`); a name `appTargetFor`
knows (a folder with `deploy.config.json`) is refused with "<app> already exists; a site ask is for a new site".
It then lists every page of the token account's open issues for the same marker (kind + app, and for a block the same
block id or none) and searches open titles (epics left out; a title hit that is a block ticket for another app or block id
is not counted); a match returns the matches and creates nothing unless `createAnyway: true`.
Else it makes ONE issue: labels `type:feat` + `app:<app>` or `poc:<app>` when that label exists (for a block, the label follows the folder:
`app:` for `apps/`, `poc:` for `pocs/`), never `work-this`; body line 1
is the marker `<!-- asked-in-claude:v1 kind=<kind> app=<app or -> -->` (a block adds ` block=<blockId>`), then the provenance
header, `## 👤 For humans` and a `Dedup-checked:` line. A block body has the line `👁 What to look at: <app>
/admin/<team>/block-preview/<blockId> — you should see <sight>` right after the provenance header (first, so the pipeline's
first-match reader always takes it), and a `## 🤖 For agents` section of fixed lines (folder only, block-authoring,
`.global.vue`, `croutonLayoutBlocks` entry, i18n, unit tests, owner looks once at the preview, plan copies the 👁 line)
before `Dedup-checked:`; none may hold a picture-before-building phrase (`SIGNOFF_PATTERN`, tests enforce it).
A site body has `👁 What to look at: none — an empty new site; the owner opens the preview himself` right after the provenance
header, and after the description a `## 🤖 For agents` list of fixed lines (`siteAgentLines`): the name-clash check, `pnpm build:packages`,
the one `pnpm crouton init <name> --site --poc --domain <newSiteStagingDomain> --owner-email <name>@<newSiteOwnerDomain> --email-from <newSiteEmailFrom>`
command (the three `runtimeConfig.newSite*` settings, Worker vars in `wrangler.jsonc` env.staging; a site ask is refused with
'the settings for new sites are not complete: …' when one is empty, #6100), never
`poc:scaffold-deploy`, commit the migrations and `--lockfile-only` lockfile, regenerate `app-urls.generated.json` and the db-tool
workflows, `FRESH`, the `poc:<name>` label, nothing in `packages/`, empty site only, the rest listed as still to do, and
the PR names the staging sign-up link (`https://<name>.<newSiteStagingDomain>/auth/register?email=…`).
`start_work` accepts a marker with or without `block=`. `start_work { number }` adds `plan-first` then `work-this` only to an open issue (not a PR) created by
the token's account with the marker on its FIRST line (a trailing `\r` ignored) and none of `work-this`, `parked`,
`status:blocked`, `no-plan`; anything else is refused with zero writes. A 403/404 names the missing "Issues: Read and write". Never call `fetch` as a property of an object (`gh.fetchImpl(...)`): Cloudflare Workers throw "Illegal invocation" when `fetch` runs with a non-global `this`; take it into a local first (`const { fetchImpl } = gh`). The test fake in `tests/ask-work-core.test.ts` enforces this (#5678).
A connection registered while the scope was `logs` is refused with `invalid_scope` when it asks for `status`; remove the connector in the Claude app and add it again.
Owner-only: every tool first calls `requireMcpOwner()` (`server/utils/mcp-owner.ts`, rule in `mcp-owner-core.ts` →
`isOwnerSession`), which returns an MCP `isError` result for anyone but `NUXT_STATUS_OWNER_EMAIL` (a second user, e.g.
the review login, can exist). Signed-out connect: the provider sends Claude to `/auth/login?…&sig=…`; the app's own
`app/pages/auth/login.vue` rebuilds the authorize address with `connectReturnPath` (`shared/connect-return.ts`: drops
`sig/exp/ba_iat/ba_pl/ba_param` and `prompt=login`) and redirects to `/signin?redirect=<it>`; the emailed link lands back
on it signed in and the provider continues to `/auth/consent`. The consent line for `status` is the only string in
`i18n/locales/{en,fr,nl}.json` (merged with the layers'). `/connections` lists the owner's consents and revokes one
(`app/utils/claudeConnections.ts`, a copy of velo's helper with a copy of its tests in `tests/claudeConnections.test.ts`). The status tests
run real better-auth on SQLite, so `pnpm test` first runs `scripts/ensure-sqlite-binding.mjs` (rebuilds
better-sqlite3's native binding only when an `--ignore-scripts` install left it out). A real connect only works on status.pmcp.dev: the
token audience is `<BETTER_AUTH_URL>/mcp`, not a PR preview host.

## Pipeline board

The **Pipeline** tab (#4349, `components/dashboard/PipelineTab.vue` + `PipelineCard.vue`) shows every open pipeline
ticket as a card in one of six columns: Queued · Working · In review · Waits on you · To test · Done today. It is a
read-only `CroutonKanban` (`readonly`, cards can't be dragged); tapping a card opens the ticket on GitHub. The page
re-reads `GET /api/status/board` every 30 s while visible (D1 plus the KV read-at record, never GitHub); the top line
says when the card sync last read GitHub (`readAt`), not when the page re-read.
Rows live in the `items` collection, layer `pipeline` (table `pipeline_items`, one row per issue; a PR folds into the
issue its body closes). The column is worked out at READ time by `stageOf` in `server/utils/board-core.ts` from the row
and the current waiting inbox cards (a PR card counts for the row whose `prNumber` it is), first rule wins: closed
≤ 24 h → done (older: hidden) · `parked` → hidden · `traffic:waiting` → queued · `status:to-test` → test · `epic` → hidden · a waiting
card → you · an open PR with no `no-go` on its head → review · `work-this`/`delegate`/`delegate-pi`/`plan:approved`
(or a `no-go` head) → working · else hidden. Planning and building are one Working column. An epic gets a new row
only when its column is To test (`status:to-test`, #5700).
Writer: the inbox card sync (`writeBoard` in `cards-sync-run.ts`, rules in `boardFromLists`) at the end of every run,
from the lists it already read plus one read of every open issue (`/issues?state=open`, all pages, #5700). It writes a
new row only when `stageOf` gives a column; `stageSince`/`order` move only when the stage changes. Only when every list
read and the open-issue read succeeded: a row whose issue is not open gets `closedAt`; a row whose issue is open but
in no list takes its current labels, an empty `closedAt` and stage null; a row whose `stageSince` is later than the
sync's start is left alone; a row whose PR is no longer open loses its PR fields, and rows closed > 24 h ago are
deleted. A failed open-issue read closes nothing (cards are unaffected).
A failed board write lands in the sync's `error` and never changes the card counts.
Second writer: the GitHub webhook (#4350, `server/utils/board-webhook.ts` `writeBoardEvent`, rules in `boardFromEvent`)
updates the one row an event describes, from the payload alone (never a GitHub read), after the dirty mark: an issue
event (or a comment on a plain issue) sets title/url/labels/closedAt (a new row only when `stageOf` gives a column; a
closed issue with no row adds none); a PR / PR-review event folds into the row of the issue its body closes (existing
rows only), sets the PR fields but never the issue's `labels`, clears `checksRed` on a new head, and a closed PR clears
the PR fields; a pipeline-bot build-review comment on the row's PR sets `verdict`/`verdictSha`. A failed write is
logged and the webhook still answers 202. Red-check badge: a completed `workflow_run` of the `CI` workflow on a PR whose
row's `prHeadSha` is the run's head sets `checksRed` (`failure` → true, `success` → false, anything else unchanged)
and `checksSha`; it never marks dirty. The sync can't repair a missed `workflow_run` (it makes no extra reads).

## Map data

The data for the map page (#5704; rules in `server/utils/map-core.ts`). The card sync stores one KV snapshot per team
(`status-map:<teamId>`, `writeMap` in `cards-sync-run.ts`) built from the full open-issue list plus the chat claims,
only when the label lists (`complete`), the open list (not `null`) and the claims (not `null`) all read OK — otherwise
the old snapshot stays. It makes no extra GitHub read; the KV store is passed in by both callers (endpoint and clock).
Per open issue (PRs dropped): `parent` from `parent_issue_url` (a closed parent → `parent: null` + `closedParent`),
`blockedBy` from `Blocked-by:` lines (`scripts/lib/parse-blockers.mjs`, open numbers only), epic `progress` from
`sub_issues_summary`, reduced labels, `chat` (a `CHAT_COLORS` name or null) + `chatId` from `claimsByTicket`, and `work`
(false with no `type:*` and no `epic` label — kept, so the tab can count hidden ones), and `initiative` (`{ slug, title }`
or null, #5854): an issue's single `initiative:<slug>` label, `title` = the label's GitHub description with `Goal: `
removed and the first letter upper-cased (the description's wording on purpose, so names live in one place; no
description → the slug); two or more such labels → null; an epic never inherits; a ticket without its own label takes
its nearest open epic's result, skipping tickets in between (one with two or more labels, a closed parent or a loop →
null). `mapView` returns `initiative: null` for snapshots written before this field. `GET /api/status/map` is
owner-only, reads KV + D1 only, and joins `stage`/`checksRed` (`boardView`), `prNumber` (the row) and `prDraft` (the
snapshot's `draftPrs`) and `cards` (#5890: ids of the waiting inbox cards on the issue or on its PR via the row's
`prNumber`, oldest `askedAt` first, `[]` when none; the rule is `cardOwner` in `board-core.ts`, shared with the board's
waits-on-you); before the first sync it answers `data: null` plus a text, never a 500.
The tab's layout is worked out by the pure `mapLayout` and `mapStatus` (`app/utils/map-layout.ts`, #5744, #6071): it
hides non-work issues (counted) and parked ones (counted), draws epics as groups and other tickets as cards, and returns Vue Flow
nodes plus blocker→waiter edges. The map is one column (#5918): one section per initiative (#5872; the top-level node's
`initiative`, a card inside a box stays in the box's section; no initiative → "None", last), under each other at x 0,
each opening with a `mapHeading` node (returned as `headings` beside `nodes`, ids `h-<slug>` / `h-none`) `SECTION_GAP`
below the section above it. Order top to bottom: a section with work waiting on you or to test, then one with running
work, then A→Z. One width for the whole map: every heading and top-level group is as wide as the widest top group,
parked ones included, so the switch never changes it. With `showParked`, a parked part is added at the bottom: parked
work dimmed (`data.parked: true`) under headings `h-<slug>-parked` (`data.parked: true`), in the live sections' order,
then parked-only initiatives A→Z, None last. A live heading counts only its not-parked work, a parked heading only its
parked work; nothing already shown moves when the switch flips. The Pipeline column names live in `app/utils/pipeline-columns.ts` (`PIPELINE_COLUMNS`).

## Map page

The map (#5749; on its own page since #5960, the first screen at `/` since #6028: `pages/index.vue` rendering `components/dashboard/MapTab.vue`) draws the map data on one canvas you drag and pinch.
A tap on a card or an epic box opens it in place (`MapOpenCard.vue`, a `UModal` with `:portal="false"` inside the
`[contain:layout]` canvas): its waiting questions through `CardsCard`, read from the page's own inbox list
(`/api/teams/<team>/inbox-cards`, re-read every 30 s), with a line saying what a tap posts (`tapLine`, `app/utils/map-open.ts`)
and an "Open on GitHub" link, plus a "Waits on #n · title" line per blocker on the map, with a "Show on map" button that closes the card and frames that ticket at the top of the canvas (#5994). On hold with no question here, it says the notes on GitHub say more. The panel closes when its last question is answered (#5895). Rule: a tap on the map opens; it
never leaves the app. Dragging or pinching opens nothing.
Above the map, the "Waits on you" strip (#6002, `MapWaitsStrip.vue`, pills from the pure `mapStrip`/`pickPill` in `app/utils/map-strip.ts`): one row, "Waits on you · <count>" (only with pills, #6028), then one yellow pill per map node (ticket or epic box) with open questions in the page's inbox list (`#<n> <title>`, title cut short, ` · <count>` for more than one), plus one pill per waiting question with no place on the map right now (a parked ticket while "Show parked" is off, an "other issue", a PR of no ticket on the board). Oldest question first. The row scrolls sideways and keeps its height. With no pills it shows one line from `stripEmptyLine` (#6028, reads the page's inbox load state through MapTab's `inboxState`), first match wins: the load error (red), "Loading…" (first list, no cards), "Checking GitHub…" (the page's GitHub read still running), "Could not check everything on GitHub." (grey, after a failed or partial read; the alert above has the detail), else "Nothing waits on you.". Above the strip, in one `mb-3 space-y-3` wrapper: `GithubNotes` and a warning alert for the sync error. The page is a column down to just above the bar (`h-[calc(100dvh-4.5rem-env(safe-area-inset-bottom))] min-h-fit` on the UContainer); the canvas takes what is left (`flex-1 min-h-80`), no guessed height; on a short screen CroutonFlow's 400 px minimum applies and the page scrolls; about 17 px of ground stays above the bar (#6097). A tap on a node's pill only moves the map so that node stands at the top (the same `showOn` as "Show on map"), it never opens the card; while a card is open the modal takes the tap and only closes. A tap on a loose pill opens that question by itself in `MapOpenCard.vue` with `loose` instead of `node` (number and title, no badges, no "Waits on" lines), closing when the question leaves the list; one panel at a time.
Data → layout → canvas: the page (`pages/index.vue`) fetches `GET /api/status/map` and the stored inbox cards (lazy, so they show before GitHub answers), then on mount reads GitHub once (`openFirstScreen` in `app/utils/inbox-core.ts`: `POST /api/cards/sync`, list again, then `after` re-reads the map and bumps the notes' `tick`, also after a failed sync). Rule: the first screen is the one that reads GitHub when the app opens. It re-reads the map and the stored cards every 30 s while visible and when the page becomes visible again (stored only, never syncs; skipped while the GitHub read runs); `mapLayout` turns the nodes into Vue Flow nodes + edges + the hidden counts (shown as one line);
`CroutonFlow` (`@fyit/crouton-flow`, extended in `nuxt.config.ts`) draws them in `data-mode="ephemeral"`, no controls, no
minimap, no fit on mount. No overview map on purpose: the map is one tall column of initiative sections, so on a phone a
minimap draws it unreadably small and Vue Flow's minimap ignores touch; "Top" does that job (#5777, #5918). Node types:
`mapHeading` → `MapHeadingNode.vue` (one line: initiative title, then epics/tickets count; a parked-part heading reads
`<title> · parked · <counts>`, dimmed; not clickable), `mapGroup` → `MapGroupNode.vue` (an epic box, `HEADER` 116 tall above its contents: a grey pause and/or lock icon only when it is on hold or waits on another ticket (never its cards' icons), number (a button: a tap opens the box, #5895), "To test" (green badge), title, the yellow "Waits on you" line when it waits on him, progress bar; a grey patch (`bg-muted/50`, no outline, no chat colour; a box inside a box comes out one shade further from the ground; the chat's name shows in the opened epic, #6048)) and `mapTicket` → `MapTicketNode.vue` (the Pipeline
card, `PipelineCard.vue` with `fill`, at the layout's 220 × 118: status icons in its `#lead` slot before the number, the yellow line in its `#line` slot under the title (both slots empty on the Pipeline tab), then badges in this order: "To test" (green), red check, draft PR (subtle), package last; what does not fit in 220 × 118 is cut from the end. A chat is a small dot in its colour at the right end of the number line (PipelineCard's third slot `#trail`, empty on the Pipeline tab), never its name; the name shows only in the opened card (a subtle badge with the dot). With `fill` the card is a top-aligned flex column, so a short title starts at the top, #6097). Status rule (#6071, `statusTone`/`mapStatus` in `app/utils/map-layout.ts`): on the map a status is a small grey icon left of the number, never a word: blinking dot (`i-lucide-circle-dot`, `animate-pulse`, still with reduce motion) = running (Working / In review), pause = On hold (`status:blocked` with no card here), lock = Waits on #n (an open `Blocked-by:` ticket on the map; a plain node then shows only the lock), hourglass = Queued, check = Done today; not started or a recurring chore shows no icon. "To test" stays a green badge, a red check a red badge. What waits on him (an open question card here, not when queued or to test, or the `you` stage) is one yellow dot with "Waits on you" under the title (`MapWaitsLine.vue`, used by the ticket card and the epic box) and no status icon (a lock can still show). No "Blocked"; no other status is yellow. The opened card (`MapOpenCard.vue`) is where the words are: "Waits on you" (yellow, with the dot) then one subtle badge per `status` entry with its icon in front. The title shows once: a question card whose title is the panel's title hides its `<h3>` from the eye (`sr-only`, via `provide('mapPanelTitle')` read by `cards/Body.vue`); every question card keeps its own GitHub link, and the panel's own "Open on GitHub" shows only when no question is shown (#6097). Chat names become
colours only in `app/utils/chat-colors.ts` (`chatHex`). Read-only: every node has `draggable: false`, `connectable: false`, and `focusable: false` (nodes, headings and lines), so the button inside a card is its only Tab stop;
the handles only anchor the lines (invisible). Show parked (a page-level switch in `pages/index.vue`, kept for the visit, off at
first) adds the parked work dimmed (`opacity-60`) at the bottom of the map, under its initiative's heading marked parked; the counts line then says they are shown. Lines are 2 px
with a matching arrowhead in one colour (`EDGE_COLOR`, `EDGE_WIDTH`). Start view: `focusBounds` is set on first load only,
to the top of the map (`headings[0]` x and width, which is the map's full width) with the canvas's height-to-width ratio,
top at y=0, so the map fills the width with its first heading at the top; neither the "Show parked" switch nor the 30 s
re-read moves the camera. The "Top" button (bottom-left) sets a fresh rectangle for the same start view, so the camera returns even when the
numbers are unchanged; "Show on map" (opened card) sets a fresh rectangle of the same width with that ticket at the top (`boxOf`). Extending crouton-flow also brings its admin Flows page (`/admin/[team]/flows`) and API
(`/api/crouton-flow/teams/[id]/flows/…`), whose `flow_configs` table is in migration `0009` (and crouton-collab's
`/api/collab/*` routes; live sync stays off).

Look (#6048): the app follows the phone (no `colorMode` key, no switch); neutral is Tailwind `neutral` (`app.config.ts`); the four surfaces are set for light and dark in `app/assets/css/main.css`. On the map surfaces are told apart by their grey, never by an outline (canvas, epic box, card, opened card — `tests/ground-rule.test.ts`); no dot pattern (`:background="false"`); colour only on what the owner must notice (waits on you, To test, red check, the selected bar entry).

## Clock

The Worker's cron (`*/10 * * * *`, in `env.staging.triggers` of `wrangler.jsonc` only, so PR previews and
production get none) fires `server/plugins/clock.ts`, which calls `onTick` in `server/utils/clock-tick.ts`.
It does nothing unless the Worker has `CLOCK_ENABLED=1`; then it mints one Harness App installation token
(`server/utils/github-app.ts`, a copy of crouton-feedback's `githubApp.ts`; env `HARNESS_APP_ID`,
`HARNESS_APP_PRIVATE_KEY`, `HARNESS_APP_INSTALLATION_ID`, pushed by deploy-app.yml on staging only — never
the owner's `GITHUB_TOKEN`) and starts each job due in that 10-minute slot (`dueJobs` in
`server/utils/clock-jobs.ts`) with `workflow_dispatch` on `main` and input `clock: 'true'` (so a gated
workflow behaves as its timed run, not a hand start), logging `clock: <workflow> → <status>`.
A row has `every` (`hour` | `day` | `week` | `month`) and `minute`, plus `hour` for day/week/month,
`weekday` for week (0 = Sunday, as cron) and `day` for month; all times UTC.
A tick that never arrives is skipped, with no catch-up. In the :00 and :30 slots, or any slot where KV `cards-sync:dirty-at` is newer than `cards-sync:synced-from` minus 6 min, it also runs the inbox card sync (at most one a tick; only an ok, unthrottled run advances `synced-from`) with
the owner's `GITHUB_TOKEN` (not the App token), before and independent of the dispatches, and writes
`clock:cards-sync:last` = `{ at, ok, counts, readErrors, error? }` to KV. To add a job: add a row to `CLOCK_JOBS`, give the workflow `workflow_dispatch` with a boolean `clock`
input, make any manual-only branch check `!inputs.clock`, and remove its `schedule:`.
The **Clock** tab (`components/dashboard/ClockTab.vue`, fed by `GET /api/status/clock`) shows each job's last due slot,
whether a clock run (workflow_dispatch by `nuxt-harness[bot]`, titled the workflow's name) started within 20 min of it
and how it ended, and the next due slot; rules in `server/utils/clock-status-core.ts`. A clock run cancelled before it
started a job counts as ran when a run of the same workflow (any actor or event) created within 20 min after it
succeeded; its link then opens that run. A row is `missed` only when the filtered list and the unfiltered list
(`runs?per_page=100`, up to 3 pages, read only for a row in doubt) both show no clock run in the slot, the unfiltered list
reaches back to the slot, and neither is older than the stored row (`olderThanStored`, more than 20 min earlier); otherwise
the row is `unknown` ("?") with "GitHub's answer for this job was out of date" or "GitHub's list did not go back far enough
to check this job" (or the read's error), keeping the stored row's last run (`unsureStatus`, `settle`). GitHub's filtered
list was seen answering with old data on 26 Dec, 30 Dec and twice on 1 Jan (#6140). A 403 on the runs list means the
status token needs Actions: read (every row shows `unknown`). A 12th row, `inbox stuck check`, is built from that KV
record (`cardsSyncStatus` in `clock-status-core.ts`): ok < 40 min, failed when `ok` is false, missed when older, grey
`before-clock` with no record before `CARDS_SYNC_SINCE` or on a Worker without the clock; its read errors are row text,
not the tab banner.
`GET /api/status/clock` reads only the stored copy (KV `status-clock:<team>`, #6132) and never GitHub; the rows are as
of the copy's `readAt`, and one job's row error shows as the line's problems; only the inbox-check row is built live.
Before the first write it answers the inbox row alone with 'Not read yet. The list fills in at the next read of GitHub.'

## GitHub webhook

`POST /api/github/webhook` (#4309, rules in `server/utils/webhook-core.ts`) lets a GitHub change reach the inbox within
~10 min instead of up to 30. It checks `X-Hub-Signature-256` against the Worker secret `GITHUB_WEBHOOK_SECRET` (pushed
by deploy-app.yml from the repo secret `STATUS_WEBHOOK_SECRET`; bad/missing → 401, nothing stored), answers `ping` 200,
ignores any repo but `runtimeConfig.githubRepo` and any event but issues / issue_comment / pull_request /
pull_request_review / workflow_run (204), never calls GitHub, writes KV `cards-sync:dirty-at` (at most every 5 min) → 202,
then updates the Pipeline board row (above; owner team from `NUXT_STATUS_OWNER_EMAIL`). `workflow_run` only updates the
board's red-check badge and never writes the dirty mark (202).
The next clock tick syncs when that mark is newer than `cards-sync:synced-from` − 6 min. Two never-cleared timestamps,
not a flag the clock clears, because KV reads can be ~60 s stale: a cleared flag could make a webhook skip its write
and lose the change. The map (`/`) and the inbox page (`/inbox`) re-read their stored cards (no GitHub sync) every 30 s while visible and when
the tab becomes visible again (`rereadDue` / `relistInbox` in `app/utils/inbox-core.ts`).
Owner step: set the repo secret `STATUS_WEBHOOK_SECRET`, redeploy, then add a repo webhook (Settings → Webhooks) at
`https://status.pmcp.dev/api/github/webhook`, content type `application/json`, the same secret, events Issues,
Issue comments, Pull requests, Pull request reviews, Workflow runs (until Workflow runs is ticked the red-check badge
never shows; nothing else changes).

## GitHub limit banner

`POST /api/gh-wait` (#4909, rules in `server/utils/gh-wait-core.ts`) takes a CI job's report that it is waiting for
GitHub's limit. Signed `x-hub-signature-256` with `deriveWaitKey(GITHUB_WEBHOOK_SECRET)` = HMAC-SHA256(secret,
"gh-wait-report"), bad/missing → 401, bad fields → 400, nothing stored; stored as KV
`gh-wait:<run_id>:<attempt>:<job>:<leg>` until its own `until` + 2 min → 204; never calls GitHub.
`GET /api/status/gh-wait` (owner only) lists the waits whose `until` is still ahead (`activeWaits`). The map and the inbox
show a 'Waiting for GitHub until HH:MM · N jobs' banner from it (`components/GithubNotes.vue`, #6028) on load and on their 30 s re-read; a new wait can take
~90 s to show (KV up to 60 s stale). CI jobs report here through `.github/actions/gh-wait` (`report-key: ${{ secrets.STATUS_WEBHOOK_SECRET }}`) and `reportWait` in `scripts/lib/gh-wait.mjs` (#4920): one signed POST per wait, 3 s cap, never fails the job.

## Browser console logs

`GET /api/status/logs?app=<app>&key=pr<N>|staging&level=<log|info|warn|error>&session=<visit>&minutes=<1–10080, default 60, or 10080 with a session>` (#4682, #5341) returns
`{ data: { worker, entries: [{ t, level, msg, path, session, repeat }] }, error }`, newest first, at most 200 — what that
PR preview's or staging's browser console sent (one visit when `session` is given) (crouton-feedback, `src = browser-console`). Owner-only; it asks Cloudflare's Workers
Observability query endpoint live each time and stores nothing (Cloudflare keeps 7 days). PR previews and staging keep browser
logs (`key=main` → 400). Pure logic: `scripts/lib/cf-logs-core.mjs` (shared with `scripts/preview-console.mjs`, which the fix bot runs before a diagnosis, #4855); the Cloudflare call itself: `server/utils/cf-logs-read.ts` (also used by `read_console_logs`). The account id + token are pushed to shared staging
only, so a PR preview of status answers `Cloudflare logs token is not set on this Worker`.
Owner step: Cloudflare → My Profile → API Tokens → custom token, Account → **Workers Observability → Read**, scoped to the
one account; save it as the repo secret `STATUS_CF_LOGS_TOKEN`. Proven 1 Dec 2026: a Read-only token returned 15 entries from `velo-pr4650`.

## Owner email

The single email allowed to sign in is read from the Worker var `NUXT_STATUS_OWNER_EMAIL` only.
It is never committed (public repo). The owner sets it on the Worker (Cloudflare dashboard or
`wrangler secret/var` for the `staging` and production environments). Unset = nobody can sign in.

Local dev: put it in an untracked `.env` as `NUXT_STATUS_OWNER_EMAIL=...`.
