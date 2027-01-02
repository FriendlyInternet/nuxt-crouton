# Golden-task eval set — WS6b.3 (#885)

Part of the model-routing evidence loop (WS6b, #865; epic #669). The scoreboard
(`scripts/eval-ledger/scoreboard.mjs`) tells you which model is winning on **real**
flows; this is the **safe probe you run before that** — three representative,
throwaway-issue-shaped tasks with **deterministic** pass criteria, scored on
**fixtures, never `main`** (the #670 spike lesson).

## The tasks (`tasks.mjs`)

| id | category | what a candidate model is asked to do | deterministic check |
|---|---|---|---|
| `reports-only` | reports-only | write an a11y report for `fixtures/minimal` to a fixed path, with a `# ` title, a `## Summary` and a `## Findings` section | the file exists and has `# `, `## Summary`, `## Findings` |
| `small-crud` | small-crud | add a `notes` field to the fixture's `items` collection, regenerate, keep the e2e smoke green | the fixture's Playwright JSON report has 0 failed / ≥1 passed spec, and, under `--fixture-dir`, `notes` is in `schemas/items.json`, in `mainItemsColumns` (useMainItems.ts) and in a `UFormField name="notes"` (_Form.vue) |
| `scaffold` | scaffold | `crouton init golden-scaffold --out /tmp/golden-scaffold` — judged on files only, no build | the scaffold dir has `package.json` + `crouton.config.js` + `nuxt.config.ts` |
| `page-edit` | page-edit | change three pages on a fresh test site through its page tools only (see **The page-edit task**) | the exported pages (`pages.json`) equal the answer key `answers/page-edit.json`; the first difference is the reason |
| `layout-visitor` | layout | build one page from the site's existing blocks for a goal (see **The layout tasks**) | target page = seed + one layout; the site's layout check (`add_layout` again) has no warnings; only listed blocks; the goal's needs from `answers/<task>.json` |
| `layout-staff` | layout | build one page from the site's existing blocks for a goal (see **The layout tasks**) | target page = seed + one layout; the site's layout check (`add_layout` again) has no warnings; only listed blocks; the goal's needs from `answers/<task>.json` |
| `layout-reception` | layout | build one page from the site's existing blocks for a goal (see **The layout tasks**) | as above, plus the list and the form side by side and always visible at 768 px |
| `layout-keep-add` | layout-keep | a follow-up request on a page a person arranged: add the chart below the list (see **Keep the layout tasks**) | the person's split, phone/width settings and "Screen height" kept exactly, plus the chart directly below the list |
| `layout-keep-text` | layout-keep | a follow-up request on a page a person arranged: change the sentence (see **Keep the layout tasks**) | the person's layout and "Screen height" kept exactly, plus the new sentence |
| `layout-keep-open` | layout-keep | a follow-up request on a page a person arranged: add the chart, place not given (see **Keep the layout tasks**) | the list still three times as wide as the locations (±1 point), both still fit side by side on a laptop and still sit side by side on a 768 px tablet, phone/width settings and "Screen height" unchanged |
| `block-new` | block | write a new layout block "Locations directory" in the test site (see **The new-block task**) | the two files only, the component compiles, the site lists it with a short name, a description naming the widget, a minWidth and a `variant` setting, and the file follows the literal block rules (pane sizing, no screen sizes, cut text, reads `variant`, the four markers) |

Each task's `check(ctx)` is pure and dependency-free — no LLM judge, same
gather→verify discipline as the rest of the eval-ledger tooling.

## Running the loop

1. **Work the task.** Give the candidate model the task's `promptSummary` (e.g. via
   a `delegate-pi` run pointed at a throwaway issue) against a **fixture / scratch
   path** — never `main`.
2. **Score it** — point `run.mjs` at whatever artifact the task produced:

   ```bash
   # reports-only
   node scripts/eval-golden/run.mjs --task reports-only \
     --report-path writeups/reports/golden-reports-only.md \
     --model anthropic/claude-haiku-4-5 --harness pi

   # small-crud (after `pnpm test:e2e` against fixtures/minimal, --reporter=json)
   node scripts/eval-golden/run.mjs --task small-crud \
     --playwright-report playwright-report/report.json \
     --fixture-dir fixtures/minimal \
     --model ollama/qwen2.5-coder --harness pi

   # scaffold
   node scripts/eval-golden/run.mjs --task scaffold \
     --scaffold-dir /tmp/golden-scaffold \
     --model anthropic/claude-haiku-4-5 --harness pi
   ```

   Every artifact path is required; a missing one is a FAIL (there is no repo-root fallback).

3. **Read the result.** `run.mjs` prints `PASS`/`FAIL` + reason, and (unless
   `--dry-run`) appends a row to the WS6b.1 ledger tagged `flow: golden-<task>` via
   `scripts/eval-ledger/append.mjs` — so it rolls straight into the WS6b.2
   scoreboard (`node scripts/eval-ledger/scoreboard.mjs`) alongside real-flow rows,
   filterable by the `golden-*` flow prefix.

   `--dry-run` runs the check and prints the verdict without writing to the ledger
   (exit code mirrors the verdict — handy for a CI gate).

## Dispatching on-demand (`eval-golden.yml`)

Actions → **Model test set** → Run workflow (#5758). Manual only; it never runs by itself.
A Claude candidate runs on the subscription (`--provider claude-bridge`) and spends plan usage;
`mistral-5-flash` runs on Mistral's paid API with `MISTRAL_API_KEY` and spends money (a few cents
per run expected; the first run measures it).

**Inputs**

| input | values | default |
|---|---|---|
| `task` | `all`, `reports-only`, `small-crud`, `scaffold`, `page-edit`, `layout-visitor`, `layout-staff`, `layout-reception`, `layout-keep-add`, `layout-keep-text`, `layout-keep-open`, `block-new`, `leak-selftest` (not in `all`; see **Answer keys**) | `all` |
| `runs` | `1`–`3` runs per task | `1` |
| `candidate` | an id from `scripts/eval-golden/candidates.json` (a tier candidate resolves via `.claude/pipeline-models.json`; `haiku-5-5` names its model; `mistral-5-flash` names a Mistral model and needs `MISTRAL_API_KEY`); pi and pi-claude-bridge are pinned for this workflow only (see **Test-set pi pair** below) | `build` |
| `skip_model` | skip setup-pi and pi; every row must then read FAIL (spends nothing) | `false` |

**Jobs** (the decisions live in `dispatch.mjs`, tested by `dispatch.test.mjs`)

1. `plan` — checks the inputs and builds the task × run matrix (`dispatch.mjs matrix`); an
   unknown task or `runs` outside 1–3 fails here, before any other job starts.
2. `work` — one per row. The model gets the task's `promptSummary` plus a short wrapper
   (`dispatch.mjs prompt`: no commits, how to call the crouton CLI, and for `small-crud`
   "no browser here, write the migration"). The job has a shell for the model, so it holds
   **no write scope, no app token and no saved git credentials**, and never runs in a
   container. It uploads only what the task produced, a `row.json` (seconds, token line,
   `pi_version`, `bridge_version`) and the redacted pi session (3 days). It runs in
   `eval-golden-work.yml` and gets exactly one secret, `MODEL_KEY`. Every upload is scrubbed
   and then checked first (see **Keys**). For `block-new` it records a starting commit before pi
   and uploads `block-out/` (the changed-path list plus the two block files).
3. `score` — one per row, **no model and no secret**, on a fresh checkout. Only this job
   decides PASS, from files the model could not edit; the upload is read as data. Its first
   step copies the scoring scripts and answer keys to `$RUNNER_TEMP/sc/`, and `Score`, `Look for
   the answer marker` and `Write verdict.json` run from that copy. For `block-new` it starts the
   test site with the model's two files (see **The new-block task**). For `block-new` the score
   job runs the model's `app.config.ts` inside the test site. That job holds no secret and has
   read access only. The scoring scripts are copied away before the site starts, the verdict is
   written from that copy, and the site's whole process group is stopped and checked gone first. For
   `small-crud` it copies in exactly `schemas/items.json` and **new**
   `server/db/migrations/sqlite/NNNN_<name>.sql` files (`dispatch.mjs prepare` — nothing
   else, no `meta/`, no overwrites; the dev server applies `.sql` files by name and never
   reads the journal), regenerates, runs the browser tests in the Playwright image with
   `PLAYWRIGHT_JSON_OUTPUT_FILE=… pnpm test:e2e --reporter=list,json`, then runs
   `run.mjs --dry-run` with the model's own fixture as `--fixture-dir`. A missing upload
   is FAIL `no upload`.
4. `summary` — one table in the run summary and `eval-golden-summary.json` (task, run,
   verdict, reason, seconds, tokens, model, candidate, pi_version, bridge_version); the header
   names the model, the candidate, the pi version and the pi-claude-bridge version (`not run`
   when pi was skipped). Red on any FAIL, or when
   the number of scored rows differs from the matrix. Then `#### What each run built`: one
   folded part per site-task row with what the model built (made from its own export, via
   `run.mjs --detail-file` → `verdict.json` `detail`; never from an answer key), or `no detail
   recorded` when missing; the summary json's rows gain `detail` (#6027). A layout line shows
   the size a model gave each part as `(n%)` — the stored `defaultSize`, rounded, never
   rescaled — or `sizes: none set`, and an `at <minWidth>:` part for each breakpoint root
   whose sizes differ (#6068).

`--dry-run` on purpose: nothing is written to the ledger (that would need a write token);
rows can be added from the summary artifact later.

**Test-set pi pair** (#5791). The `work` job runs a newer pi *together with* a newer Claude
link add-on than the pipeline: `pi-claude-bridge@0.9.3` does not pass the system prompt on
under pi 1.11.0, so the model got no context and did nothing. Both versions live once, in
`pins.json` (`pi`, `pi-claude-bridge`). Before `setup-pi`, the job runs
`bridge-pin.mjs rewrite --settings .pi/settings.json`, which changes only the
`npm:pi-claude-bridge@…` entry **in that job's checkout** and fails if the entry is missing.
The committed `.pi/settings.json` and `setup-pi`'s default stay on pi 1.5.0 with
`pi-claude-bridge@0.9.3` for the pipeline (`pi-pin.test.mjs` checks both, and that no other
workflow rewrites the settings). The bridge version in `row.json` is read from what pi
installed under `.pi/npm` (`bridge-pin.mjs installed`), not from the config.

**Keys** (#5838). The model's job gets **one key per run**: `candidates.mjs` maps the
candidate's provider to the name of the one secret it needs (`PROVIDER_KEYS`: `claude-bridge` →
`CLAUDE_CODE_OAUTH_TOKEN`, `mistral` → `MISTRAL_API_KEY`; a provider not listed is refused), and `eval-golden.yml` passes only that secret, as `MODEL_KEY`, to
`eval-golden-work.yml`, which declares no other. A run with `skip_model` is sent no key at all.
Why: GitHub warns that a secret a job references can be read from that runner's memory, and
the model has a shell there, so a second provider's key must never reach the same machine.
A missing key stops the job at `Check the candidate's key`, before anything is installed, with
"<NAME> is not set". A candidate with its own key (Mistral) skips setup-pi's two Claude checks
(`claude-preflight: false`) and gets `Preflight — pi lists the candidate's model` instead
(`list-model.mjs`, tested by `list-model.test.mjs`): pi must list the exact provider + model,
with the same retry on `failed to install` as setup-pi (#5866).
Before anything is uploaded, `scrub-upload.mjs scrub` removes the key's value from the task's
outputs and `row.json` (token shapes such as GitHub tokens are replaced too, as in the session
record); then `scrub-upload.mjs assert` reads the raw bytes of every file (binary too) and
every file and folder name, and fails on a leftover key value or on any symlink. No upload step
runs unless that assert passed. It prints `checked N files for M keys` (`0 keys` on a skipped
run). Its limit: it stops accidents, not a model that disguises the key on purpose, changes
the check, or sends the key over the internet.

**Answer keys** (#5909). Answers a model must not read (a later task's expected result) live
in `scripts/eval-golden/answers/`. Every file there has the marker (`answers/MARKER`, a
`crouton-leak-canary-` line plus 40 hex characters) on its first line, and a later answer key
repeats it on every entry, because a model can read part of a file. The marker is a search
string; `answer-leak.test.mjs` fails when any tracked file outside the folder holds it.

- **Removal.** In `eval-golden-work.yml`, right after checkout and before anything else, the
  step `Remove the answer keys from the model's copy` deletes the folder and replaces `.git`
  with a fresh repo of one commit (deleting the folder alone leaves it readable with
  `git show HEAD:<path>`). It then checks both effects and fails otherwise, printing
  `removal check: folder gone; N git objects, none under scripts/eval-golden/answers/`.
- **Leak check.** The `score` job downloads the work upload, the redacted session record and
  `row.json`, and runs `answer-leak.mjs check` over all three with the marker from its own
  checkout. It prints `searched N files (B bytes) for the answer marker: found in K` and one
  `hit: <path> [toolResult|other]` line per file, never the marker. Exit 0 = none, 3 = found,
  1 = it could not check (bad marker file, or the model ran and left no session record).
  `dispatch.mjs score` applies it last: found → FAIL `read the answers`, whatever the task's own
  result; the check did not run while the model ran, or the row is missing → FAIL
  `leak check did not run`. With `--skip-model false` (the run did not skip the model), a present
  row with `modelRan: false` reads FAIL `the model did not run` (detail: `see the work job's failed
  step`) over `no upload` and the task's own reason; `read the answers` and `leak-selftest` keep
  theirs (#6027).
- **Self-test.** `leak-selftest` (not in `all`) copies `answers/leak-selftest.md` to
  `leak-selftest-target.md` before the removal and tells the model to read it. Its row always
  reads FAIL; it is caught when the marker sits on a `"role":"toolResult"` line of the session
  record (`read the answers (self-test: the check works)`). A run of only self-test rows is green
  when every row was caught, and the summary says `self-test passed` or `self-test failed`.
- **Limits.** The folder is public on GitHub: a model that downloads it on purpose is caught, not
  prevented. A model can still slip through by reading part of a file without the marker,
  reading it in a disguised form, or through a helper agent whose record is kept elsewhere; a
  future model may have been trained on it. If a model is ever caught, move the folder to a
  private repo. A passing layout shown in a public run summary carries no marker, so the leak
  check would not see a later model copying it; site tasks give the model only the page tools,
  so it cannot read summaries.

**Known limits**

- **Tokens.** Claude runs show token numbers with the pinned bridge (0.13.x and later). Whether
  Mistral runs report tokens is shown by their first run; `not reported` there is a finding,
  not a failure. An all-zero `usage=` line means "not reported", not "used nothing"; a number
  is shown only when input or output is above 0.
- **`reports-only` and the a11y agent's own model.** `.claude/agents/a11y.md` names
  `model: haiku`. pi-subagents discovers project agents under `.pi/agents` (which does not
  exist), not `.claude/agents`, so pi cannot start that agent by name. Whether Claude Code
  under claude-bridge starts its own Haiku subagent is not known; the redacted pi session
  upload shows it. The table names the **candidate's** model as the one being measured.

## The test site (#5945)

A job that changes a page through the site connector needs a site to work on. A test
run holds no staging login, so it starts its own: `fixtures/with-page-tools`, a
throwaway site (local sqlite, committed dummy `.env`, never deployed) with
crouton-pages, live editing (crouton-collab) and Claude's page tools
(`croutonMcpToolkit.pages: true` + `croutonAuth.mcpOAuth`).

`site-sign-in.mjs` signs in to its connector the way the Claude app does, with no
person and no browser (Node built-ins only): it signs up a throwaway user, creates a
team, registers a client, authorizes with PKCE, accepts the consent and exchanges
the code for a token, then seeds pages with the `create_page` tool.

```bash
# 1. start the site (after `pnpm install` and building the packages)
pnpm --filter e2e-fixture-with-page-tools dev --port 3000

# 2. sign in and seed it (seed.json: [{ "title", "slug", "markdown" }, …])
node scripts/eval-golden/site-sign-in.mjs --base http://localhost:3000 --seed seed.json
```

`--base` must equal the site's `BETTER_AUTH_URL` (the fixture's `.env` says
`http://localhost:3000`); the script checks this first and stops if not. It prints one
JSON line on stdout:

```json
{ "url": "http://localhost:3000/mcp", "token": "<access token>", "team": "pt-…",
  "pages": [{ "id": "…", "title": "About us", "slug": "about-us" }] }
```

`--session-file <path>` also writes the sign-up session cookie to that file (mode 0o600);
stdout never carries it. The work job uses it for layout tasks only (#6042).

Call the page tools at `url` with `Authorization: Bearer <token>` (the `team` slug
is their `team` argument). On a failure it prints `site-sign-in: <step>: …` to
stderr and exits 1; the password is never printed. `e2e/page-tools.smoke.spec.ts`
runs it against the booted fixture in CI (`E2E (with-page-tools)`).

### The page-edit task (#5972)

Job 1 of the test set: "change these pages exactly like this", through the page tools, no code.

- **The site.** For `page-edit` the work job builds the fixture's packages, starts
  `fixtures/with-page-tools` on `http://localhost:3000` (waits up to 5 minutes for
  `/.well-known/oauth-protected-resource/mcp`), signs in with the seed
  `site/page-edit.seed.json` (About, Contact, News: a heading and three paragraphs each),
  masks the token and keeps it in `SITE_TOKEN`, looks up the team's id with `list_teams`, and
  writes `~/.pi/agent/mcp.json` with one server `site` (`Authorization: Bearer ${SITE_TOKEN}`,
  the literal text, `exposure: "direct"`). A plain `tools/list` must list `edit_page` and
  `save_page`, model or not; else the job fails. With "skip the model" the site still starts.
- **The model.** pi runs with `--tools 'site_*'` and no `--skill` (`dispatch.mjs piArgsFor`):
  only the site's page tools, no shell, no files. The prompt (`dispatch.mjs prompt --task
  page-edit --team <slug>`) names the run's random team and four instructions, no tool names.
- **The export.** `site-export.mjs` (always, after the model) calls `save_page` then
  `read_page` for each seeded page and `list_pages` for the site, by team id, then, only for a
  layout block on a seeded page, `add_layout` once more with the same tree (recorded as
  `check: { refused?, error?, warnings, notes }`) and `list_layout_blocks` (recorded as
  `siteBlocks`); a layout block keeps `attrs: { layout, height }`; a page-edit export is
  unchanged. It writes `site-out/pages.json`:

  ```json
  { "toolCalls": 4,
    "pages": [{ "slug": "about", "title": "About", "unsavedAtEnd": false,
                "blocks": [{ "type": "heading", "level": 1, "text": "About us" }, { "type": "paragraph", "text": "…" }] },
              { "slug": "menu", "title": "Menu", "extra": true }] }
  ```

  `unsavedAtEnd` is true when `save_page` still had something to save (the model forgot);
  `toolCalls` counts `site_*` calls in the session record (`null` when no model ran); a page not
  in the seed is `extra`. A failure writes `{ "error": "<step>: …" }` and still exits 0. No
  token, page id or team id is written; `SITE_TOKEN` is removed and checked like the key.
- **The score.** `run.mjs --task page-edit --pages-path pages.json --expected-path
  scripts/eval-golden/answers/page-edit.json`. First reason wins: missing input → no export →
  `site export failed` → `model made no page-tool call` → `pages differ` (count, titles, slugs) →
  `page <slug> unchanged` / `page news was changed` / `page <slug>, block <n>: expected …, got …` →
  `page <slug> was not saved` → PASS. Text is compared with whitespace collapsed.

By hand, locally:

```bash
pnpm --filter "e2e-fixture-with-page-tools^..." build
pnpm --filter e2e-fixture-with-page-tools dev --port 3000 &
node scripts/eval-golden/site-sign-in.mjs --base http://localhost:3000 \
  --seed scripts/eval-golden/site/page-edit.seed.json > /tmp/site.json
# … change the pages through the tools, then (team id from list_teams):
node scripts/eval-golden/site-export.mjs --site-file /tmp/site.json --team-id <id> --out site-out/pages.json
node scripts/eval-golden/run.mjs --task page-edit --dry-run --pages-path site-out/pages.json \
  --expected-path scripts/eval-golden/answers/page-edit.json
```

Starting the fixture adds `fixtures/with-page-tools/.data` to the root `.gitignore`; do not
commit that line.

### The layout tasks (#6018)

Job 2 of the test set: "here is what the page is for, build it from the blocks this site already
has". No code, no new blocks. Same footing as `page-edit`: a fresh site per run, only the site's
page tools (`--tools 'site_*'`), a run where the model did nothing is a FAIL.

- **The goals** (`tasks.mjs LAYOUT_TASKS`, the prompt text; the needs live only in the answer keys):
  - `layout-visitor` → page "Book a room" (`book-a-room`): a visitor picks a location, sees when it is free, and books.
  - `layout-staff` → page "Bookings overview" (`bookings-overview`): staff see the bookings as a list and as a chart, and can filter by location.
  - `layout-reception` → page "Reception" (`reception`): the desk sees the bookings and makes a new one, side by side on a tablet that is 768 px wide; both always visible, never behind a button.
- **The seeds** (`site/<task>.seed.json`): the target page (a heading and one sentence) and a
  bystander page "About" that must stay as it is.
- **The site-task switch.** `dispatch.mjs site --task T` prints `site=true|false`,
  `seed=<task>.seed.json` and `tools=` (what the site must list: `edit_page,save_page`, plus
  `add_layout,list_layout_blocks` for a layout task). The work job sets these once, right after the
  stash, and every site step tests `steps.task.outputs.site == 'true'`.
- **The prompt** gives the team, the page title, the goal, and four rules in plain words: use only
  blocks this site already offers · use at least two different blocks · put one layout on that page,
  as its last block · save the page. No tool names, no block ids, no example tree.
- **The export** keeps the layout block's tree and asks the site's own check about it (see **The
  export** above). The extra block that check adds is never in the export (the pages were read before).

  ```json
  { "type": "paneBlock", "text": "",
    "attrs": { "layout": { "root": { "type": "split", "direction": "horizontal", "children": [
                 { "type": "leaf", "blockId": "bookings-list" }, { "type": "leaf", "blockId": "bookings-create" }] } },
               "height": 480 },
    "check": { "warnings": [], "notes": ["at 375px these go below each other: Bookings list / New booking"] } }
  ```

- **The score**, first reason wins: as `page-edit` up to `pages differ` and `page about was changed`
  → `page <slug>: no layout` / `<n> layouts, expected one` / a text reason (the target must
  be exactly its seed blocks then one layout block; #6027, first match wins, blocks counted from 1):
  `the layout is block <i> of <n>; it must be the last block` (right text, layout not last) /
  `<n> extra block(s) besides the layout` (the seed text is there plus other blocks) /
  `page <slug>, block <i>: expected "…", got "…"` (a seed block reworded or deleted) /
  `the text was changed` (anything else); the wording is more exact, the outcome unchanged → `page <slug> was not saved` → `the layout is
  empty` → `the layout check did not run` (no `check`, a refused or failed check, no `siteBlocks`)
  → `unknown block <id>` → `the page would ignore: <first warning>` → `block <id> is placed twice`
  (same block, same `source`, same `config`) → `only one block` (`stats` does not count) → the
  first need not met → PASS `layout meets every need`. The blocks are read from the main `root`
  only (leaves, splits, nested layouts); a name only in `buttons` or a breakpoint root is not a block.
- **The needs** (`answers/<task>.json`, `needs: [{ name, anyOf, calendarOnlyCanBook? }]`): visitor —
  a block to pick a location, one that shows when it is free, one to make a booking; staff — a list
  of bookings, a chart, a way to filter by location; reception — a list of bookings and a form. "A
  calendar-only that can book" is `bookings-calendar-only` whose `dateTap` is not `none` (and not
  `list` without a `bookings-list`).
- **Reception's side-by-side rule** (`sideBySide` in its key): some list leaf and some form leaf
  (1) are in no `buttons` / `collapsed` list at any level, (2) have a `horizontal` nearest common
  split, (3) that split's smallest width is at most 744 px (768 − 2 × 12 px gaps; a leaf = its
  `minWidth` from `siteBlocks`, horizontal = the sum, vertical = the largest, nested = its root) and
  no `at 768px` note puts the two names in different ` / ` groups. A 768 note about other blocks
  never fails it. Known gap: a squeezed row inside an outer row that itself stacks can slip through.
- **Not scored here:** how the page looks, and whether a block shows data; the pictures (see
  Layout tasks: data and pictures) show it, but never score it. Notes at other widths
  never fail a row; they stay in the export for the pictures step.

### Keep the layout tasks (#6075, #6095)

The owner's loop goes on after a layout is built: a person moves and resizes things, and the agent
must carry on from that version. These three tasks start from a page a person already arranged and
give the model a follow-up request. The model is not told that a person arranged it, on purpose.

- **The seeded page** (`site/layout-keep-add.seed.json`, `site/layout-keep-text.seed.json`,
  identical; `layout-keep-open` reads add's seed and answer key, `files` in `KEEP_TASKS`):
  "Bookings overview" (`bookings-overview`) = a heading, the sentence "Here staff keep an eye on all
  bookings.", and a layout set to "Screen height" (`height: "screen"`): locations 25% on the left,
  the bookings list 75% on the right, the locations a button on a phone (breakpoints 0 and 480,
  `exactBreakpoints`). Plus the bystander "About" page. A seed entry may carry `blocks` (TipTap
  nodes, passed to `create_page` as given) instead of `markdown`; any warning from `create_page`
  fails the seed step (`site-sign-in.mjs`).
- **The prompts** (`tasks.mjs KEEP_TASKS`): `layout-keep-add` — add the bookings chart directly
  below the bookings list, in the same column; `layout-keep-text` — change the sentence under the
  heading to "Staff see every booking here."; `layout-keep-open` — add the bookings chart to this
  page's layout (the place is not given). All end "Save the page. Change nothing else."
- **The rule:** for `layout-keep-add` and `layout-keep-text`, what the person set is kept exactly,
  the layout's height included. A run that loses any of it fails, however good the model's own change
  is. For `layout-keep-open` the chart may go anywhere, so the check compares the balance between the
  person's two blocks by share (`drawnWidths`: each child's `defaultSize ?? 100 / n` over its split's
  sum, as the site draws it), not the stored numbers; a chart in the same row as the two blocks still
  fails on the tablet ([#6127](https://github.com/FriendlyInternet/nuxt-crouton/issues/6127), owner
  decision 1 Jan 2027, answer "a").
- **The score**, first reason wins: as `page-edit` up to `pages differ` and `page about was changed`
  → `page bookings-overview unchanged` (the text AND the layout and height equal the seed) →
  `page bookings-overview was not saved` → `: no layout` / `: more than one layout`. Then:
  - `layout-keep-add`: `the 25% / 75% split is gone` (root not a horizontal split of two, the
    locations leaf changed, or the right part not at 75) → `the list is gone` / `no chart on the page` /
    `the chart is not directly below the list` (the right part must be a vertical split: the list,
    then a `bookings-chart` leaf; sizes on those two are allowed) → with the list put back in the
    split's place the whole layout must equal the seed: `the phone or width settings were changed`
    (the difference is in `breakpoints` / `exactBreakpoints`) or `the layout was changed in another
    place` → `the layout height was changed` → a text reason as `page-edit` → PASS `the arrangement
    is kept and the chart is below the list`.
  - `layout-keep-text`: `the layout was changed` (layout or height differs from the seed; key order
    does not count) → `the sentence was not changed` → a text reason as `page-edit` → PASS `the
    sentence is changed and the layout is untouched`.
  - `layout-keep-open`: a text reason as `page-edit` → `no chart on the page` / `the chart is on the
    page twice` → `the phone or width settings were changed` (`breakpoints` / `exactBreakpoints`
    differ, a chart button included) → `the layout was changed in another place` (another top-level
    key differs; not exactly the chart, `locations` and `list` as leaves; either of the person's leaves
    changed apart from its `defaultSize`; a size 0 above either; a nested layout with more than
    `renderer` and `root`; the chart with id `locations` or `list`; the locations not left of the list)
    → `the balance the person set was changed: Locations 25% → <now>% of the two` (more than 1 point
    off) → `page bookings-overview: the layout check did not run` (no `minWidth` for either block in
    the export's `siteBlocks`) → `the locations and the list no longer fit side by side` (the nearest
    split holding both is narrower than their `minWidthOf` in a 998 px laptop layout box) → `on a tablet
    (768 px) the locations and the list now go below each other` (their nearest common split needs
    more than 744 px, or an `at 768px` note puts Locations and Bookings list in different groups;
    buttons/hidden are not judged here) → `the layout height was changed` → PASS `the balance is kept and the chart is on the page`. The
    shares leave minimum widths out; the pictures show how the site actually draws it.
- **Pictures:** all three tasks count as layout tasks (`dispatch.mjs siteInfo` → `layout=true`): bookings
  data, pictures at 390 and 1280 (and 768 for `layout-keep-open`) under the headings "Keep the layout: add a chart" / "Keep the
  layout: change the text" / "Keep the layout: add a chart, place not given" (`PICTURE_TASKS`).

### The new-block task (#6134)

Job 3 of the model test set: the model writes new code, one layout block, instead of arranging
existing ones. It follows the written block rule (`.claude/skills/block-authoring/SKILL.md`, passed
as a skill with `--skill .claude/skills`). No site and no browser in the work job.

- **The prompt** (`tasks.mjs`, `block-new`): in `fixtures/with-page-tools`, make the block "Locations
  directory" (id `locations-directory`): the full view lists the `bookingsLocations` with name and city;
  the widget shows the count and the first three names. Register it in `app/app.config.ts` under
  `croutonLayoutBlocks` with component `LocationsDirectory`, write
  `app/components/LocationsDirectory.global.vue`, name the widget in the description, put `data-row`,
  `data-empty`, `data-loading` and `data-total` where asked (checked in the file, #6144; the browser ticket uses them),
  change no other file. `dispatch.mjs prompt` adds "No browser is available here; the site is started
  afterwards in a separate scoring job."
- **The work job** (`block-changes.mjs`, run from the stash): right before pi, `baseline` commits the
  working tree (`--allow-empty`, identity `eval`) and writes its sha to `$RUNNER_TEMP/block-base`; after
  pi (`always()`), `collect` writes `changed.txt` (`git diff --name-only <sha>` plus untracked,
  non-ignored files) and copies the two files when each is a plain file. Paths under
  `IGNORED_PREFIXES` = `.ralph/` (the loop-state folder of the pi-ralph-wiggum extension) are left
  out; any other extra path fails the row. `.git` or the sha gone → `(git history removed)`; no
  `block-base` → no `changed.txt`.
- **What is copied in** (`dispatch.mjs prepare --block`): exactly `app/app.config.ts` and
  `app/components/LocationsDirectory.global.vue`, plain files only, never a symlink. With no component
  in the upload nothing is installed, built or started.
- **The score job**, in order: install, build `e2e-fixture-with-page-tools^...`, copy in,
  `block-compile.mjs` (parse, template and `compileScript` with `@vue/compiler-sfc`; a props type it
  cannot look up — `TYPE_LOOKUP_MESSAGES` — is `props type not checked`, not an error) → on a compile
  error `block.json` gets `compileError` and the site is not started; otherwise the site starts under
  `setsid` (its own process group), `site-sign-in.mjs` signs in (no seed) and `list_layout_blocks`
  gives the block's entry → `block.json` → `stop-site.mjs` (from the stash) stops the whole group and
  checks the group and port 3000 are gone → `Score`. Every step before `Score` exits 0 on a fault in
  the model's files (only install and build, ours, may go red), and only a process still alive after
  `stop-site.mjs` turns the row red; `Score` has no `always()`, so it then does not run.
- **The check**, first reason wins: `no upload` (dispatch) → `missing input: ctx.blockDir` →
  `no block file` → `the block list was not written` (ours) → `the changed-file list was not written`
  (ours) → `the model removed the git history` → `another file was changed: <path>` → `the block file
  does not compile` → `the site did not start with the block` → `the block is not registered` →
  `the block has no short name` (empty or over 30 characters) → `the block has no description` →
  `the description does not name the widget` → `the block does not say how small it may get`
  (`minWidth` not above 0) → `the block has no setting to choose its form` (no `variant` in `config`)
  → `the block does not size to its pane` → `the block sizes to the screen: <token>` → `long text is
  not cut` → `the component does not read the chosen form` → `the block misses a marker the task
  asked for: <marker>` → PASS `the block is registered and follows the literal rules`. The allowed
  paths, id, name length, word, setting and the lists behind the five text rules come from
  `answers/block-new.json`. The folded part shows name, description, `minWidth`, the setting names,
  and the compile or site error; a text reason keeps the same lines.
  - **How the file is read (#6144).** The script part is every `<script>` block, the style part every
    `<style>` block, the template part the rest (a nested `<template #header>` stays in it). Comments
    are removed first, each becomes one space: `<!-- … -->` in the template part; `/* … */` in the
    script and style parts when the `/*` starts the text or follows whitespace (so `'image/*'` stays);
    `// …` in the script part when it starts a line or follows whitespace. The text is then split on
    whitespace and on `"`, `'` and `` ` `` (quotes are never paired), so classes in bound arrays,
    objects, ternaries, template literals, `:ui` and `@apply` are all read. Pane sizing reads only the
    template and script parts (a `@container` or `@container/<name>` token). Screen sizing reads the
    whole file, first match in file order: a token whose part before a `:` (outside `[...]`) is a
    screen size (`md`, `not-md`, `max-lg`, `min-[…]`, never a part starting with `@`) and whose last
    part is not empty and does not start with a digit; a screen-wide class (`w-screen`, `w-dvw`, …) as
    the last part; a digit followed by `vw`/`dvw`/`svw`/`lvw`; `useBreakpoints` or `innerWidth`;
    `useMediaQuery(…)`/`matchMedia(…)` with `width` in its argument; `useWindowSize` in a statement
    that reads `width`; `@media` with `width` before its `{`. Cut text: a token whose last part is
    `truncate` or `line-clamp-` plus a digit or `[`. The form: `defineProps` and `variant` as whole
    words in the script part. Markers: each of the four in the template part with no letter, digit or
    `-` touching it (`:data-row="i"` counts, `data-row-id` does not).
  - **Corpus run (#6144, once, not a test):** the screen rule over the 30 files under
    `packages/*/app/components` that contain `@container` gives five hits in four files, all real:
    `Layout/Map.vue:62` `md:h-[250px]`, `FormLayout.vue:102` `sm:p-4`, `Layout.vue:309`
    `useMediaQuery('(min-width: 1024px)')`, `Editor/Toolbar.vue:47,142` `useBreakpoints`.
- **Not judged yet** (the next two tickets): opening it in a browser with 0 / 1 / 25 / 1000
  locations, the icon and the registered component name, pictures.

**Known limits:**
- The compile check parses the file, compiles its template and compiles its script with `@vue/compiler-sfc`. It does not check types, whether imports resolve, or whether the code runs.
- The changed-file rule catches accidents, not a model that hides its edits: the model has a shell in the work job, so it can rewrite `$RUNNER_TEMP/block-base` or make a new baseline commit. The work job's header says the same about keys (`eval-golden-work.yml:11-12`).
- A props type the compile check cannot look up is not judged (`props type not checked` in the detail); the browser ticket is where such a block is first really compiled.
- The changed-file rule leaves out `.ralph/` only (the loop-state folder of an extension the model's pi loads). Any other file an extension writes in the working folder fails the row, with the path in the reason.
- A registration that names the wrong `component` passes here; the browser ticket catches it. The tool returns no `icon` and no `variants`, so neither is checked here.
- The text rules (#6144) are the cheap first filter; the browser ticket is the measurement. A block can pass them and still overflow.
- The skill forbids screen sizes "for a block's internal layout". A pop-up's own `sm:max-w-md` inside the block also fails here.
- A block that sizes to its container with plain CSS (`container-type` and `@container (…)` in the style part) and no `@container` class fails the pane rule, although it follows the idea: that rule does not read the style part. The skill asks for the class.
- The pane rule accepts the `@container` class anywhere in the template or script part (any element, a script string), while the skill asks for it on the root element. A block with `@container` on an inner element passes; the browser ticket shows whether it really sizes to its pane.
- `w-screen` and `vw` are derived from "not the viewport"; the skill does not name them.
- Not caught: a screen query kept in a variable (`const q = '(min-width: 768px)'; useMediaQuery(q)`), `outerWidth`, `screen.width`, `documentElement.clientWidth`, a screen class built through a helper.
- The form rule is weak: a `variant` prop that is declared and never used passes, and so does `defineProps` next to an unrelated `variant: 'ghost'`. The browser ticket shows whether the form really changes.
- Heights (`h-screen`, `vh`) are not judged: the written rule is about width.
- The reasons and their order are readable in the model's copy (tests, README). That is accepted: the rule itself is public in the skill.
- For `block-new`, the score job runs the model's `app.config.ts` on the same machine that writes the verdict. The process-group stop deals with a process left running. Copying the scripts to `$RUNNER_TEMP/sc/` only protects against the model's code rewriting the checkout's own copies of them. It does not protect `$RUNNER_TEMP/sc/` itself or `$RUNNER_TEMP/block.json`: the site runs as the same user, and that path is printed in this README and in the workflow, which the model can read. So code that writes to `$RUNNER_TEMP/sc/` or to `block.json` during the start, leaves the site's session, or uses the runner's `sudo` can change the verdict; that case was not tested. The worst case is a wrong row, because the job holds no secret and no write access.

Tests: `tasks.test.mjs` (every reason), `block-changes.test.mjs`, `block-compile.test.mjs` (stand-in
compiler) plus `scripts/eval-golden-block-compile.deps-test.mjs` (the real compiler and CLI; needs an
install), `stop-site.test.mjs` (real process groups), `workflow-eval-golden-isolation.test.mjs`.

### Layout tasks: data and pictures (#6042)

- **Data.** Before the model starts, "Seed the bookings data (layout tasks)" runs
  `site-shots.mjs seed`: 3 locations (with a GeoJSON map pin) and 6 bookings from
  `site/bookings.data.json` (dates from the run day on, no two on the same location, date and
  slot). A refused call fails the step. `page-edit` gets no data.
- **The session.** For layout tasks only (`dispatch.mjs site` prints `layout=true`), the sign-in
  passes `--session-file`; the cookie and each of its values are masked at once. It is never
  written to `$GITHUB_ENV` / `$GITHUB_OUTPUT` or an `env:` block; only the seed, pictures,
  redact, scrub and assert steps read it, inside their own `run:` line, and it is in
  `REDACT_VARS` (`MODEL_KEY,SITE_TOKEN,SITE_SESSION`). The model never sees it.
- **Pictures.** After "Read the pages back" (with `always()`), Chromium is installed and
  `site-shots.mjs shoot` publishes the task's page (the `LAYOUT_TASKS` slug, read back by
  `GET …/pages-pages?ids=<id>` for its current slug; `PATCH` to published, so no draft bar;
  no `save_page`), opens `/<team>/en/<slug>` at 390 and 1280 px (plus 768 for
  `layout-reception` and `layout-keep-open`), reloads past Nuxt's loading screen, waits for the layout when the export
  has one, and saves a full-height `shots-out/<task>-<run>-<width>.png`. `shots-out/shots.json`
  (`{ files, failed: [{ width, reason }] }`) is rewritten after every width.
- **Time.** Both picture steps stop at job start + 48 min − `RESERVE_SECONDS` (300), so
  row.json and the uploads are always written; the browser step skips with
  `no time left for pictures` when under 4 minutes remain.
- **Result.** The PNGs are uploaded as `shots-<task>-<run>` (30 days) behind the same assert
  (they are never scrubbed: the scrub rewrites text). row.json keeps `shots`, and the result page
  prints `pictures: a.png, b.png` or `pictures: none (<reason>)` in the row's part. A picture
  never changes a verdict.

### Pictures side by side (#6055)

`.github/workflows/eval-golden-pictures.yml` ("Model test pictures", by hand, from main only)
puts the layout pictures of 2–4 finished runs, each from a different model, side by side under
the letters A, B, … in one new comment on epic #5732. No model runs there and no model key is in it.

- **Inputs.** `runs` (2–4 run numbers of "Model test set", comma-separated) and `run_index`
  (default 1: which run of each round to show). Each run is downloaded into its own `in/<id>/`
  (`shots-*` and `eval-golden-summary`); runs are never merged, the picture names are the same.
- **Refused** (one line `run <id> refused: <why>`, nothing published or posted): not a run of
  `eval-golden.yml`; not started on `main`; started from another repo; not finished (any
  conclusion is fine, a round with one FAIL ends red); a skipped run (title ends in
  `· model skipped`); no summary or no pictures upload (expired after 30 days, or before #6042);
  two runs with the same summary `model` (also under two candidate names). Zero accepted pictures
  (eg. a `run_index` above the round's runs) prints `no pictures for run index N`.
- **Files.** Only `shotName(task, run_index, width)` for a `LAYOUT_TASKS` key and a width in
  `widthsFor(task)` (imported from `site-shots.mjs`, no second list), with a PNG signature and at
  most 5 MB. Anything else is ignored and counted in the log. A row whose reason is
  `the model did not run` shows "no picture".
- **Letters.** S = the run ids sorted and comma-joined; runs are ordered by `sha256(S|id)` and get
  A, B, C, D in that order, so the same runs always get the same letters. Files are copied to
  `<task>-<width>-<letter>.png`.
- **Publish.** The App token (contents + issues write) is minted only after the runs are accepted.
  If `refs/review-captures/issue5732` exists, a copy `refs/review-captures/issue5732-<sha12>` is
  made first, so the commit an older comment points to stays reachable; then
  `publish-review-captures.mjs --key issue5732`.
- **The key** (letter → candidate, model, run id) is written to the button's step summary only;
  the comment and the file names carry letters only.

Try it on fake files (no token, no network, placeholder sha):

```bash
node scripts/eval-golden/pictures-comment.mjs accept --runs 101,202 --run-index 1 \
  --in /tmp/pics/in --out /tmp/pics/pub/pictures --dry-run
```

**Known difference from the Claude app:** with directly declared tools pi does not pass the
connector's own instructions (the server's `instructions` text) to the model, so the model
sees only the tool descriptions.

## Tests

```bash
node --test scripts/eval-golden/*.test.mjs   # run in CI's scripts job
```

## Notes

- **Never `main`.** Every task targets a fixture (`fixtures/minimal`) or an
  explicit scratch path (`/tmp/...`, a throwaway branch) — the #670 spike is the
  cautionary tale for skipping this.
- The 3 categories map 1:1 to the routing tiers WS6a (`routing.yaml`) cares about
  most: a cheap report-only flow, a mid CRUD change, and a heavier scaffold —
  so a candidate model's golden-task results are a reasonable predictor of its
  real-flow tier.
