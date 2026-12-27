# Golden-task eval set — WS6b.3 (#885)

Part of the model-routing evidence loop (WS6b, #865; epic #669). The scoreboard
(`scripts/eval-ledger/scoreboard.mjs`) tells you which model is winning on **real**
flows; this is the **safe probe you run before that** — three representative,
throwaway-issue-shaped tasks with **deterministic** pass criteria, scored on
**fixtures, never `main`** (the #670 spike lesson).

## The 3 tasks (`tasks.mjs`)

| id | category | what a candidate model is asked to do | deterministic check |
|---|---|---|---|
| `reports-only` | reports-only | write an a11y report for `fixtures/minimal` to a fixed path, with a `# ` title, a `## Summary` and a `## Findings` section | the file exists and has `# `, `## Summary`, `## Findings` |
| `small-crud` | small-crud | add a `notes` field to the fixture's `items` collection, regenerate, keep the e2e smoke green | the fixture's Playwright JSON report has 0 failed / ≥1 passed spec, and, under `--fixture-dir`, `notes` is in `schemas/items.json`, in `mainItemsColumns` (useMainItems.ts) and in a `UFormField name="notes"` (_Form.vue) |
| `scaffold` | scaffold | `crouton init golden-scaffold --out /tmp/golden-scaffold` — judged on files only, no build | the scaffold dir has `package.json` + `crouton.config.js` + `nuxt.config.ts` |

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
| `task` | `all`, `reports-only`, `small-crud`, `scaffold` | `all` |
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
   and then checked first (see **Keys**).
3. `score` — one per row, **no model and no secret**, on a fresh checkout. Only this job
   decides PASS, from files the model could not edit; the upload is read as data. For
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
   the number of scored rows differs from the matrix.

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
