# CLAUDE.md — @fyit/crouton-feedback

> Folder-specific notes only. For workflow / commit / issue conventions, defer to
> the root `CLAUDE.md` (#507) — don't restate them here.

## Package Purpose

A **drop-in in-page feedback toolkit for any Nuxt + Nuxt UI 4 app** — no
crouton-core dependency. On pages with crouton-auth's initials menu the tools open
from its **Developer** row (`$croutonUserPillExtras`, #4686); elsewhere, and while a
pop-up blocks the page, one neutral **glasses** launcher (bottom-right) opens a
dropdown of toggleable tools:

- **Console** — [eruda](https://github.com/liriliri/eruda), a mobile in-page
  devtools console, lazy-loaded on first toggle.
- **Annotate** — pin a comment on any page element; on send it builds a
  structured annotation and POSTs it to a **pluggable feedback sink** (webhook /
  Slack / Discord / GitHub), chosen by config.
- **Changelog** — a `vNN`-badged row that opens a version timeline (#1048).
  JSON-first: entries come from a committed `changelog.json`; an optional
  build-time git stamp fills the current deployed commit. Hides itself when the
  app ships no entries, so it costs nothing until an app provides one.
- **Plan** — a phase-badged row that opens a **plan** in an overlay (#1155).
  DATA-first (like Changelog): a committed plan JSON (phases/increments) is
  joined at build with the spec ledger it points at, and the overlay renders it
  **natively with Nuxt UI** (UModal · UBadge · UCard · UAlert · UCollapsible) —
  no iframe. The row badge is the active phase (e.g. `B2`). Hides itself when no
  plan is configured. Lets a build/graduation plan track *in the running
  preview*, next to Changelog, instead of in a separate file.
- **Spec walk** — the "does it still work?" facet (#1038 WS1). A `marked/total`-
  badged row that opens a **non-blocking bottom sheet** (no backdrop — the app
  stays interactive so you perform each step) and walks the app's LIVE
  behaviours one at a time: how-to-test steps, a `data-handoff` outline that
  tracks the current behaviour's element through pan/zoom, ✅ works / ⚠️ issue
  per entry, and an Export that emits the `lgtm <id>` C1 sign-off. **No build
  data of its own** — it reuses the same composed plan the Plan tool ships
  (`runtimeConfig.public.croutonPlan`), pulling the behaviours under `done`/
  `active` phases + increments. Hides itself when no plan is configured, so it
  costs nothing until an app sets `croutonFeedback.plan`. Body-mounted from its
  plugin (NOT page/app.vue — the #1039 lesson).

This package was extracted from `@fyit/crouton-devtools` (epic
[#960](https://github.com/FriendlyInternet/nuxt-crouton/issues/960)) so the
toolkit is usable outside crouton; `@fyit/crouton-devtools` now consumes it and
adds its crouton-specific tabs on top.

## Status

✅ **Epic #960 complete (all 7 workstreams).** Both tools work; a sent annotation
is dispatched to the configured sink, selectable via module option or env. The
webhook + slack paths were verified end-to-end against a real URL; discord/github
are unit-proven (payload shaping, auth, error paths). `@fyit/crouton-devtools`
consumes this module via `installModule`, and docs + the e2e smoke landed.

| Issue | Brings in | State |
|-------|-----------|-------|
| [#962](https://github.com/FriendlyInternet/nuxt-crouton/issues/962) | Launcher + tool registry + mount + Console (eruda) | ✅ |
| [#963](https://github.com/FriendlyInternet/nuxt-crouton/issues/963) | `FeedbackSink` dispatcher + Annotate + source-stamp transform (webhook sink) | ✅ |
| [#964](https://github.com/FriendlyInternet/nuxt-crouton/issues/964) | The slack / discord / github sinks — test-first (#774) | ✅ |
| [#965](https://github.com/FriendlyInternet/nuxt-crouton/issues/965) | Module-option + env config surface for sink selection | ✅ |
| [#966](https://github.com/FriendlyInternet/nuxt-crouton/issues/966) | Refactor `@fyit/crouton-devtools` to consume this module | ✅ |
| [#967](https://github.com/FriendlyInternet/nuxt-crouton/issues/967) | Docs site + e2e fixture smoke + cross-app typecheck | ✅ |

**Gating:** the launcher + tools register only in local dev or when a build sets
`NUXT_PUBLIC_CROUTON_FEEDBACK=true` (→ `runtimeConfig.public.croutonFeedback`);
the client plugins re-check at runtime, so production ships nothing. The
source-stamp transform + `/api/_feedback` and `/api/_feedback/logs` handlers register
under the same gate.

## Browser console → Workers Logs (#4620)

On a gated build (dev / review / `NUXT_PUBLIC_CROUTON_FEEDBACK=true`) the Console
plugin also SENDS what it captures to its own server, so a phone error is readable
later without a screenshot:

```
console.* / window errors / Vue warnHandler + Nuxt app:error hook (errorHandler left to Nuxt, #5626) / failed fetch (≥400 or network)
  → console-capture.ts  (onRecord hook, wall-clock t)
  → console-serialize.ts  serializeConsoleArgs → ONE redacted string ≤ 2 KB
  → console-ship.ts  queue: flush 5 s or at 20 · ≤50 entries & ≤48 KB per batch ·
                     500/page then one "limit reached" · repeats collapse · sendBeacon on pagehide
  → POST /api/_feedback/logs  (server/api/feedback-logs.post.ts → utils/browserLogs.ts)
       same-origin only · ≤64 KB · ≤50 entries · known levels · redacts AGAIN
       → one console.log({ src:'browser-console', level, msg, path, t, session, repeat?, ua }) per entry → 204
```

Redaction order (the security boundary, `console-serialize.ts`): sensitive KEYS
(`password`/`passwd`/`secret`/`token`/`apiKey`/`authorization`/`cookie`/`set-cookie`,
any case) → `[redacted]` while serializing; then on the text: Authorization header →
JWT (`eyJ…`) `[token]` → email `m***@domain` → query string dropped → 32+ char run with a
digit and a letter `[key]`; then the 2 KB cut. Known gap: an all-letter secret is not
caught by the run rule. Workers Logs is switched on for PR previews (by `toPrPreview` in
`scripts/lib/pr-preview-wrangler.mjs`) and for the staging Worker of an app that opts in
with `stagingReviewTools` (velo: `observability` in `env.staging` of its wrangler.jsonc,
#5295); production keeps its committed log settings. The route is POST-only on review builds, so it is
not in any app's `smoke.reads`. Filter on `src = browser-console` in the Worker's Logs.

### Log line (#5334)

`src/runtime/shared/logLine.mjs` (plain JS + JSDoc, no imports, so bare node can import it from
source; shipped as `dist/runtime/shared/logLine.mjs` by its own mkdist entry) points a ticket at
one visit's console entries:

- `formatLogLine({ app, key, session, from, to })` → ``Console log: `velo` · `staging` · visit `ab12cd34` · 10:02–10:14 UTC``
  plus a hidden `<!-- crouton-log {"app","key","session","from","to"} -->` marker. Throws on invalid input.
- `parseLogLine(body)` → `{ data, error }`; reads only the marker (the last one in the text wins).
  Rules: `app` `[a-z0-9-]+`, `key` `staging` or `pr<N>`, `session` `[a-z0-9]{1,16}`, `from < to`
  (integer ms). Errors: `No log line`, `Bad log line`, `Invalid app|key|session|window`.

`scripts/check-log.mjs` (run by the label router for the `check-log` label) reads it and comments
that visit's counts and its error and warning lines on the ticket.
The visit's session and page-load time live in `tools/console-visit.ts` (set by the console plugin).
Annotate calls its `flush()` before Send and sends `visit: { session, start }`; the sink writes the
log line with `key: 'staging'` (#5350).

## Feedback flow (Annotate → sink)

```
Annotate tool → click element → useAnnotate.buildAnnotation()  (capture.ts, pure)
  → POST /api/_feedback         (server/api/feedback.post.ts — the dispatcher)
    → safeUrl(body.url) → formatAnnotationMarkdown(annotation, { buildSha, githubRepository }) + resolveSink(config.sink)
      → one of: webhook | slack | discord | github   (server/sinks/*)
```

### Staging review tools (#5295)

An app can carry the review tools on its ordinary (non-PR) staging deploy by setting
`"stagingReviewTools": true` in its `deploy.config.json` (velo only). The deploy then
builds with `CROUTON_FEEDBACK_STAGING_REVIEW=true`, which `setup()` bakes into
`runtimeConfig.croutonFeedback.stagingReview` (build-time only, no `NUXT_` prefix). With
it set, BOTH `/api/_feedback` and `/api/_feedback/logs` run `reviewerGuard`
(`server/utils/reviewerGuard.ts`): only a signed-in user whose email is on
`reviewerEmails` and verified may post; any missing piece refuses with 401 (fail closed).
On a staging review build the deploy sets that list to its own Review login
(`review+<app>-main@example.com`, seeded verified) plus the owner's address when
`REVIEW_LOGIN_EMAIL`/`DIGEST_REPORT_EMAIL` is set (#5375).
On a PR preview `/api/_feedback` runs the same guard because `githubPr` is set (#3162),
while `/api/_feedback/logs` stays open (#4620). Caveat: a Worker var
`NUXT_CROUTON_FEEDBACK_STAGING_REVIEW` set by hand in Cloudflare could still override the
built-in flag at runtime — don't set one.

On a staging review build the `github` sink opens one new issue per Send and ignores any
`githubPr` left on the Worker (#5350). The app name for its `app:` label and log line is baked
at build from `CROUTON_FEEDBACK_APP_NAME` into server `runtimeConfig.croutonFeedback.appName`.
On a per-PR preview (build env `CROUTON_FEEDBACK_REVIEW_PR=true` → server `previewBuild`, public
`croutonFeedbackPreview`) a note with `target: 'issue'` opens its own issue instead of a PR
comment (#5415); `CROUTON_FEEDBACK_APP_NAME` is baked on PR previews too. The note box shows a
`UTabs` switch, **This PR** (picked each time it opens) / **New ticket**, with a hint line, only
when `croutonFeedbackPreview` is true (choice logic in `overlay/noteTarget.ts`); it sends
`target` only then. Staging and local builds show no switch, and a staging review build always
opens an issue (#5433).

Every note also carries `URL:` (the full address, cleaned server-side by `safeUrl`: hash
dropped, values of token/key/code/secret-like params shown as `[removed]`, before the note or
any sink sees it) and `Build:` (server `croutonFeedback.buildSha`, from
`CROUTON_FEEDBACK_BUILD_SHA`, which the deploy sets to the PR head commit, else
`git rev-parse --short HEAD`) (#5359).

A click resolves to its source file via the nearest `data-feedback-src` ancestor,
stamped at build time by the compiler transform (`transform/sourceStamp.ts`). The
sink is chosen by `croutonFeedback.sink` (env `NUXT_CROUTON_FEEDBACK_SINK`):

| Sink | Destination | Env |
|------|-------------|-----|
| `webhook` | generic JSON `POST {annotation, markdown}` | `NUXT_CROUTON_FEEDBACK_WEBHOOK_URL` |
| `slack` | Slack incoming webhook (Block Kit) | `NUXT_CROUTON_FEEDBACK_SLACK_URL` |
| `discord` | Discord webhook (embed) | `NUXT_CROUTON_FEEDBACK_DISCORD_URL` |
| `github` | PR comment; on a staging review build (`stagingReview`) a new issue labelled `app:<app>`, `needs-triage`, `check-log`, with the visit's log line; on a per-PR preview build (`previewBuild`) a note sent with `target: 'issue'` also opens one, with `From the preview of #N` and log key `pr<N>` (App token, PAT fallback) | `NUXT_CROUTON_FEEDBACK_GITHUB_*` |

Credentials/URLs stay in **server** `runtimeConfig.croutonFeedback`, never the
client bundle. Configure via the `croutonFeedback.feedback` module option or env:

```ts
// nuxt.config.ts
croutonFeedback: {
  feedback: {
    sink: 'slack',
    slackUrl: '…',                 // or webhookUrl / discordUrl
    github: { appId, privateKey, installationId, repository, pr } // or { token }
  }
}
```

Every field is overridable at runtime by its `NUXT_CROUTON_FEEDBACK_*` env var
(the empty-string defaults in `module.ts` are what make env mapping work). Prefer
env for secrets (`…_GITHUB_APP_PRIVATE_KEY`, `…_GITHUB_TOKEN`).

## Changelog tool config (#1048)

JSON-first data source. Point the module at a committed changelog file (array of
`{ v, note, commit? }`, newest first) and, optionally, a commit-link template:

```ts
// nuxt.config.ts
croutonFeedback: {
  changelog: {
    path: 'app/changelog.json',                                   // or inline `entries: [...]`
    commitUrlTemplate: 'https://github.com/OWNER/REPO/commit/{commit}',
    stampGitCommit: true                                          // default; false to skip the git stamp
  }
}
```

When `path` is omitted the module auto-detects `<srcDir>/changelog.json`,
`app/changelog.json`, then `changelog.json`. At build it reads + normalizes the
file and (unless `stampGitCommit: false`) runs `git rev-parse --short HEAD`,
injecting `{ entries, commitUrlTemplate, buildCommit }` into
`runtimeConfig.public.croutonChangelog`. The build SHA fills the current entry's
commit until it's backfilled on the next push; when git is absent (some CI
builds) the stamp is simply empty. No entries ⇒ the tool hides itself.

## Plan tool config (#1155)

DATA-first data source (like the Changelog tool). Point the module at a plan
overlay JSON; its `specSource` (or an explicit `specPath`) locates the spec
ledger the module joins in:

```ts
// nuxt.config.ts
croutonFeedback: {
  plan: {
    dataPath: 'graduation-plan.json',   // the plan overlay (phases/increments)
    specPath: 'spec.json',              // optional — else the plan's own `specSource`
    title: 'Graduation Plan'            // optional override (else the JSON's title)
  }
}
```

At build the module reads the plan JSON + the spec ledger and calls
`composePlan(planRaw, specRaw)` (pure, unit-tested): each phase/increment's
`specs` (a list of ids) is resolved to full ledger entries tagged with their
**bucket** (`settled`→Preserve · `stopgap`→Replace · `new`→Add), and the
**badge** is the id of the deepest `status: "active"` phase/increment (e.g.
`B2`). The composed `ComposedPlan` is injected into
`runtimeConfig.public.croutonPlan`; the overlay maps over it with plain Nuxt UI
(UModal's `#body` owns the scroll — no custom height; status/bucket colours are
Nuxt UI `color` props). No phases ⇒ the tool hides itself.

**Gotcha — no arbitrary Tailwind in package components.** A package SFC's
arbitrary classes (`h-[78dvh]`, `bg-primary/5`) aren't in the consuming app's
Tailwind content scan, so they emit no CSS. Stick to standard utilities +
Nuxt UI components (UAlert for callouts, `color` props for tint) — verified by
the earlier iframe-height regression.

The plan overlay JSON for the crouton-builder graduation is
`pocs/crouton-builder/graduation-plan.json`; a standalone HTML render (for
sharing offline) is produced by `node scripts/graduation-plan.mjs
crouton-builder` → `graduation-plan.html` (same data, separate artifact — not
consumed by the tool).

## Spec walk tool (#1038 WS1)

**No config of its own — it piggybacks on the Plan tool's data.** Set
`croutonFeedback.plan` (above) and the Spec walk row appears automatically,
badged `marked/total`. It reads the SAME composed plan
(`runtimeConfig.public.croutonPlan`) and flattens the behaviour entries under
`done`/`active` phases + increments into an ordered walk (an id listed under
both a phase and its increment appears once, first wins). No plan ⇒ no walk ⇒
the row hides itself.

The walk is the C1 sign-off gate made in-app: each behaviour shows its
`howToTest` steps and, via its `hook`, outlines the live element it targets
(rAF-tracked so it survives the app's own pan/zoom). Mark ✅ works / ⚠️ issue per
entry (persisted to `localStorage`, keyed `specwalk:<plan-title-slug>` so two
apps don't collide); **Sign off** exports `lgtm <id>` lines for the ✅s (plus the
⚠️ issues + notes) to paste back to the agent — that recorded `lgtm` is what the
done-rule derives from (never a green build). The panel is a **non-blocking**
bottom sheet (no backdrop) so you can actually perform each gesture while it's
open, and it body-mounts from the plugin (NOT page/app.vue — the #1039 lesson).

## Key Files

| File | Purpose |
|------|---------|
| `src/module.ts` | Nuxt module entry — `configKey: croutonFeedback`; registers the launcher + Console plugins + the `/api/_feedback` and `/api/_feedback/logs` server routes under the gate. |
| `src/runtime/composables/useFeedbackTools.ts` | Tool **registry** — `registerTool()` + reactive `tools`/`toggle` the launcher reads. Unit-tested. |
| `src/runtime/components/FeedbackLauncher.vue` | The glasses launcher — Nuxt UI `UPopover` of toggleable tool rows. Hides the 👓 (keeps the active-tool chips) while `useState('crouton-user-pill-extras-hosts') > 0` (an initials menu with the Developer row is on screen) unless `isPageBlockedByPopup` — a pop-up makes the initials menu untappable, so the 👓 comes back and works over it (#4686, #4616); its teleported menu gets `.crouton-feedback-layer` (z 2147483646), so it opens above any pop-up, including the `z-[60]` sign-in pop-up (#5942), while the launcher root (`.crouton-feedback-root`, 2147483647) stays one above it so a new chip is tappable over the open menu. |
| `src/runtime/overlay/developerMenu.ts` | `buildDeveloperMenuItem(tools, isActive, toggle)` — the "Developer" slide-out (one tick row per tool, badge in the label) that `feedback.client.ts` provides as `$croutonUserPillExtras` for crouton-auth's `CroutonUserPill`; `CROUTON_UI_CLASS` (`crouton-ui`) marks the row + slide-out as our UI, since Nuxt UI only lets a menu item set a class. Unit-tested. |
| `src/runtime/overlay/popupBlock.ts` | `isPageBlockedByPopup(doc)` — body `pointer-events:none` **and** an open `[role="dialog"]` that is not our UI (the initials menu is `role="menu"`, so it never counts). Unit-tested. |
| `src/runtime/overlay/mount.ts` | `mountOverlayInBody()` — appContext-mount helper (launcher + future overlays); the container gets `pointer-events:auto` + `data-crouton-ui` so overlays stay tappable over a modal (#4616), and `aria-live="off"` so Reka's `hideOthers` aria-hidden sweep skips it and screen readers still reach it (#4733); never mounts inside an iframe (`isInsideFrame`, #4701) — a same-origin preview frame re-runs every client plugin, so the launcher/tools would show twice. |
| `src/runtime/overlay/frame.ts` | `isInsideFrame(win)` — true when `self !== top` or the check throws (#4701). Unit-tested. |
| `src/runtime/overlay/modalPassthrough.ts` | `isFeedbackUiTarget()` + `installModalPassthrough()` — window capture guard so an open UModal/USlideover/UDrawer neither ignores, dismisses on, nor steals focus from taps on our UI (`[data-crouton-ui]`, `#eruda`) (#4616). |
| `src/runtime/tools/console.ts` | **Console** tool factory — eruda, lazy-loaded on toggle; injectable loader (unit-tested). Injects a floating **Close console ✕** on activate (top-left, clear of the bottom-right launcher) wired to the registry's `deactivate` via the `onRequestClose` callback — eruda hides its own entry button, so this is the panel's only reachable close (#1174). |
| `src/runtime/tools/annotate.ts` | **Annotate** tool factory — maps activate/deactivate → select-mode start/stop. |
| `src/runtime/tools/changelog.ts` | **Changelog** tool factory — `vNN` badge + open/close the timeline (unit-tested). |
| `src/runtime/tools/changelog-data.ts` | Pure changelog helpers (`normalizeChangelog` / `latestVersion` / `buildCommitUrl`) — shared by the module (build) + composable (runtime). Unit-tested, no Vue. |
| `src/runtime/composables/useChangelog.ts` | Reads `runtimeConfig.public.croutonChangelog` (entries + commit template + build SHA); shared open flag for the overlay. |
| `src/runtime/components/ChangelogOverlay.vue` | The version-timeline modal (newest first, current entry accented, configurable commit links). |
| `src/runtime/plugins/tools/changelog.client.ts` | Registers the Changelog tool + mounts its overlay. |
| `src/runtime/tools/plan.ts` | **Plan** tool factory — phase badge + open/close the plan overlay (unit-tested). |
| `src/runtime/tools/plan-data.ts` | Pure plan helpers (`composePlan` = join plan JSON + spec ledger → render-ready `ComposedPlan` · `planBadge` = deepest active phase id · `planTitle`) — shared by the module (build) + composable (runtime). Unit-tested, no Vue. |
| `src/runtime/composables/usePlan.ts` | Reads `runtimeConfig.public.croutonPlan` (the composed plan + badge); shared open flag for the overlay. |
| `src/runtime/components/PlanOverlay.vue` | The plan modal — renders the composed plan natively with Nuxt UI (UModal `#body` · UCollapsible · UAlert · UBadge). No iframe, no custom height. **Collapsible + fused with the Spec walk (#1180):** phases + increments are `UCollapsible`s, default-open only the ACTIVE one (a scannable outline on mobile, not a wall); a top "Check & sign off — marked/total" bar + each behaviour's **Walk & sign off** action call `useSpecWalk().jumpTo(id)` (closing the plan so the non-blocking walk lets you perform the gesture); each behaviour row reflects its live walk verdict (✅/⚠️/✓). |
| `src/runtime/components/PlanSpecRow.vue` | One spec-ledger entry as a `UCollapsible` (bucket + behaviour → expect/hook/how-to-test). Shows the live walk **verdict** (✅ works / ⚠️ issue / ✓ signed) and, for a walkable behaviour, a **Walk & sign off** button that `emit`s `walk` (the overlay opens the Spec walk on it). |
| `src/runtime/plugins/tools/plan.client.ts` | Registers the Plan tool + mounts its overlay. |
| `src/runtime/tools/specwalk.ts` | **Spec walk** tool factory — `marked/total` badge + open/close the walk panel (unit-tested). |
| `src/runtime/tools/specwalk-data.ts` | Pure spec-walk helpers (`walkEntries` = flatten a `ComposedPlan`'s LIVE behaviours · `stepsOf` · `selectorFor` · `exportText` = the `lgtm <id>` sign-off) — no Vue, unit-tested. |
| `src/runtime/composables/useSpecWalk.ts` | Reads `runtimeConfig.public.croutonPlan`, holds the walk + per-behaviour verdicts (localStorage, per-app scoped); shared open flag for the panel. **Scoped walk (#1180):** a `scopeIds` narrows the walked list to a subset — `walkAll()` (full regression), `walkScoped(ids)` (a plan section = "what we just did"), `jumpTo(id)` (one behaviour) — while verdicts stay global by id (a scoped pass still counts toward the overall `markedTotal`/`total`; the launcher badge is always overall). `walk` is the ACTIVE (possibly scoped) list; `marked` is scoped, `markedTotal`/`total` are overall; sign-off exports the scope when scoped, else everything. |
| `src/runtime/components/SpecWalkOverlay.vue` | The non-blocking walk panel — a **stock Nuxt UI `UDrawer` in non-modal mode** (`:modal="false" :overlay="false"`, `direction="bottom"`): no backdrop, so the app stays interactive while you perform each gesture (the reason it isn't a `USlideover`/`UModal`, which trap the page). Content in the `#body` slot; steps, `data-handoff` outline tracker (rAF), verdicts, `lgtm <id>` Export. **Minimize + dismiss via the native handle (#1180):** the drawer's own snap points (`[0.4, 0.92]`) — drag the grab handle down to a peek, up for the full walk, or all the way down to **dismiss** (`open→false`). **No ✕** on the drawer; when dismissed a floating **re-entry pill** (`started && !open`, bottom-centre) re-opens it without the Plan → walk round-trip, and the pill's own ✕ (`end()`) fully leaves the session. State (idx/verdicts/notes/scope) is module-singleton + localStorage, so snapping/dismissing loses nothing. Readable walk text (base-size behaviour, un-muted steps). Standard-utility styling only (no arbitrary Tailwind — see the gotcha). |
| `src/runtime/overlay/envProfile.ts` | **Environment profile (#1181)** — a dependency-free `readEnvProfile(win?, nav?)` → `{ device, os, browser, viewportW/H, dpr, touch, orientation, ua }` (UA heuristic; `null` on server) + `formatEnv` one-liner. Stamped onto the Spec-walk sign-off export (`specwalk-data.exportText`'s new `env` arg, via `useSpecWalk`) and the Annotate payload (`capture.ts` `Annotation.env` / `buildAnnotation`, via `useAnnotate`), so every sign-off / feedback says WHERE it was checked. Pure + testable. |
| `src/runtime/plugins/tools/specwalk.client.ts` | Registers the Spec-walk tool + body-mounts its panel (`mountOverlayInBody`, the #1039 lesson). |
| `src/runtime/composables/useAnnotate.ts` | Annotate state + DOM select/highlight + POST to `/api/_feedback`. Never annotates our own UI: `[data-crouton-ui]`, `#eruda`, and `.crouton-ui` (the Developer menu inside the initials menu, and every Annotate toast, which carries that class so a tap on its Open action isn't annotated, #5400) — `isOurs`. Sends the console visit; `send(text, notify, target?)` adds `target` to the body only when given, and hands each message to the caller as a Nuxt UI toast (`AnnotateToast`): a linked "Ticket #N créé" (`duration: 0`, an Open action) or a 2.6 s message; a 401 says "Only the review login can send notes here" (#5350, #5375). |
| `src/runtime/components/AnnotateOverlay.vue` | Annotate overlay — highlight + Nuxt UI comment panel; messages go through the host app's `useToast()` (no hand-built toast: its classes aren't in any app's Tailwind scan, #5375); on a per-PR preview (`public.croutonFeedbackPreview`) a This PR / New ticket `UTabs` switch above Send (#5433). |
| `src/runtime/overlay/noteTarget.ts` | Pure note-target choice (#5433): `NoteTarget`, `DEFAULT_NOTE_TARGET` (`'pr'`), `NOTE_TARGET_ITEMS`, `noteTargetHint`, `targetToSend(previewFlag, choice)` (the choice only when the flag is `true`). Unit-tested. |
| `src/runtime/overlay/capture.ts` | Pure capture helpers + `formatAnnotationMarkdown` + `safeUrl` (selector / source-file / Markdown / address cleaning). Unit-tested. |
| `src/runtime/transform/sourceStamp.ts` | Build-time `data-feedback-src` stamper (compiler transform). Unit-tested. |
| `src/runtime/server/api/feedback.post.ts` | `POST /api/_feedback` → validates + dispatches to the configured sink. Requires the note text and page only; a missing element becomes `body`, so a tap on empty space is still sent (#5409). |
| `src/runtime/server/api/feedback-logs.post.ts` | `POST /api/_feedback/logs` → browser console batches → one `console.log` per entry (Workers Logs), 204. Logic in `server/utils/browserLogs.ts` (`parseBrowserLogs`, `isOwnOrigin`). Tested through real h3 (#4620). |
| `src/runtime/tools/console-capture.ts` | Early capture buffer (#1080), replayed into eruda; wall-clock `t` + `onRecord` hook (#4620). |
| `src/runtime/tools/console-serialize.ts` | Pure `serializeConsoleArgs` / `redactLogText` / `capBytes` — the redaction boundary for shipped logs (#4620). |
| `src/runtime/tools/console-visit.ts` | The current visit's `{ session, start, flush }` — `setConsoleVisit` (console plugin) / `getConsoleVisit` (Annotate) / `resetConsoleVisit` (tests); `null` on builds without the console plugin (#5350). |
| `src/runtime/tools/console-ship.ts` | Pure `createConsoleShipper` (queue/limit/repeat) + `packBatches` (≤50 entries, ≤48 KB bodies) + `createLogSend` (sendBeacon on hide, else fetch) + `wrapFetchForLogs` (failed fetch → entry) (#4620). |
| `src/runtime/server/sinks/` | `types.ts` (`FeedbackSink`), `webhook.ts` · `slack.ts` · `discord.ts` · `github.ts` (the four sinks), `index.ts` (`resolveSink`). |
| `src/runtime/server/utils/githubApp.ts` | Dependency-free WebCrypto App-token mint used by the `github` sink. Unit-tested. |
| `src/runtime/server/utils/reviewerGuard.ts` | `reviewerGuard(event, config)` — verified reviewer email or refuse. Used by `/api/_feedback` (when `githubPr` or `stagingReview` is set) and `/api/_feedback/logs` (when `stagingReview` is set) (#3162, #5295). Tested via `feedbackAuth.test.ts` / `feedbackLogs.test.ts`. |
| `src/runtime/plugins/feedback.client.ts` | Mounts the launcher into the host app's `<body>` context and installs the modal passthrough guard. |
| `src/runtime/plugins/tools/console.client.ts` · `annotate.client.ts` | Register the two tools (Annotate also mounts its overlay). The Console plugin is also the ONLY place the log sender is created (#4620). |
| `module.mjs` | Build-less dev entry (re-exports `src/module.ts`). |
| `build.config.ts` | unbuild config — module entry + per-dir mkdist runtime entries. |
| `playground/` | Plain Nuxt UI app (no crouton-core) that installs the module + wires Nuxt UI CSS. |

## Boundaries (what stays OUT of this package)

- **No `@fyit/crouton-core` dependency.** Peer deps are only `nuxt` + `@nuxt/ui`.
- **No DevTools-tab / collections / operations / events code** — that is
  crouton-specific and stays in `@fyit/crouton-devtools`.
- Identifiers are neutral (no `Crouton*` prefixes in moved code) so the module
  reads as a standalone library.

## Development

```bash
pnpm --filter @fyit/crouton-feedback build      # unbuild → dist/
cd packages/crouton-feedback/playground && pnpm dev   # boot the demo app
```
