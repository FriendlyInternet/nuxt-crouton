# Loop Station — committed inventory data

This folder holds the **committed** output of the Loop Station context-budget
inventory (WS1 of epic #926, sub-issue #927).

## `history.jsonl`

One JSON record per relevant merge — appended by
`.claude/skills/loop-station/append-history.mjs`, produced by `gather.mjs`. It is
**committed on purpose**: the volume is tiny (~one short line per merge that
touches the harness), and keeping it in-repo means the metric travels with the
code it measures and stays `git blame`-able. The runtime *trace* (WS2) is the
only Loop Station dataset that is gitignored — not this.

Each record (see `gather.mjs` for the exact shape):

| field | meaning |
|-------|---------|
| `generatedAt` / `commit` / `pr` | when, and the merge/PR that caused the point |
| `tokenizer` | `anthropic` (count_tokens) or `heuristic` (offline fallback) — **don't compare a trend across two tokenizers** |
| `totals.alwaysOnTokens` | root `CLAUDE.md` token weight (the always-on budget) |
| `totals.tokens` / `byKind` | all measured artifacts, split by claudemd/skill/agent |
| `scorecard` | green/amber/red bands for length / redundancy / drift-risk (formulas, not LLM) |
| `redundancy` | corpus shingle redundancy %, per-file self-redundancy, top restated pairs |
| `coldWrites` | per-CI-workflow cold-write totals (always-on + prompt) for each LLM workflow |
| `artifacts` | per-file tokens / bytes / lines |

The **first line is a heuristic-tagged seed** (generated without an API key); the
first CI run on a relevant merge writes the first `anthropic`-tagged point.

## Regenerate by hand

```bash
# print a record (uses count_tokens if ANTHROPIC_API_KEY is set, else heuristic)
node .claude/skills/loop-station/gather.mjs --pretty

# append it to history.jsonl (idempotent per commit)
node .claude/skills/loop-station/gather.mjs | node .claude/skills/loop-station/append-history.mjs
```

## `findings.jsonl` — what the reviewers caught (#1570, #5572)

One record per problem a review gate found on a PR, written once when that PR merged.
Loop Station counts them per reviewer; it scores no author. Committed for the same reason as `history.jsonl`: tiny volume, and the metric
travels with the code it measures. Names + refs + severity only — **no payloads**.

| field | meaning |
|-------|---------|
| `gate` | the reviewing gate/skill that raised it (`code-review`, `red-team`, …) — or the later catcher for an escaped defect (`human-revert`) |
| `severity` | `critical`/`high`/`medium`/`low` |
| `author_ref` / `author_flow` | the PR the finding is on (part of the dedupe key) + its flow |
| `status` | `pending` (counts nothing yet) · `confirmed` (real problem, counts) · `rejected` (false positive) |
| `escaped` | `false` = caught in review · `true` = shipped, caught later (`missed_gate` names the gate that missed it) |
| `confirmed_via` | how it was confirmed: `fix-merged` / `reverted` / `lgtm` / `incident` |

The first line is a real datapoint (the #862 escaped-defect revert).

```bash
# append a finding
node scripts/eval-ledger/append-finding.mjs --gate code-review --severity high \
  --status confirmed --confirmed_via fix-merged --author_flow task-worker \
  --author_ref https://github.com/.../pull/123

# what the reviewers caught (markdown / --json / --html)
node scripts/eval-ledger/accountability.mjs
```

## `first-reviews.json` — first build-review answer per PR (#5559)

How many PRs were good at their first build review, week by week.

```json
{ "readUntil": "<ISO time the last read started>",
  "rows": [ { "pr": 2981, "ts": "2026-10-28T19:29:02Z", "verdict": "no-go", "failed": ["5", "6"] } ],
  "sentBack": [ { "n": 5682, "ts": "2026-12-24T10:00:00Z" } ] }
```

- **`failed`** (#5682): on a `no-go` row, the ids of the ❌ checklist items (1–7) of that first
  review. `go` rows have no `failed` key.
- **`sentBack`** (#5682): one `{ n, ts }` per owner comment that sent work back — a line starting
  `**Worker:**`, or a comment starting `not ok`. "By the owner" is checked with `isOwner`
  (`scripts/lib/owner.mjs`; Bot accounts never count). Deduplicated on `n` + `ts`.

- **Rule:** a PR counts once, by the first `go` or `no-go` our bots gave it, in the week
  (Mon–Sun UTC) of that answer. `needs-owner` is skipped; the next answer counts. A week is
  shown only once all of it was read (it ended before `readUntil`); weeks start at 2 Nov 2026.
- **Who writes it:** the `findings` job in `weekly.yml`, every Monday, through `data-pr.sh`
  (an auto-merge data PR). Each run re-reads from one day before `readUntil`, so a missed week
  is caught up by itself.
- `weeklyFirstReviews({ readUntil, rows })` in `scripts/first-reviews.mjs` gives the weekly
  `{ week, from, reviewed, approved }` list.

```bash
node scripts/first-reviews.mjs   # needs GH_TOKEN + GITHUB_REPOSITORY; appends new PRs
```

## `run-tokens.json` — tokens per run, week by week (#5667)

How many runs each step had per week, how many stored their tokens, and the median tokens per run.

```json
[ { "week": "2026-W52", "from": "2026-12-21", "runs": 12, "withTokens": 10,
    "tokens": { "input": 100, "output": 200, "cache_read": 300, "cache_write": 400 },
    "stages": [ { "stage": "plan", "runs": 3, "withTokens": 2, "median": 250 } ] } ]
```

- **Rule:** only full weeks (Mon–Sun UTC), by each run's `ended_at` (or `ts`); the running week
  gives no row. A run without tokens counts in `runs` but is left out of `withTokens` and the
  median. A run's total is input + output + cache read + cache write; the median is rounded, and
  `null` for a step with no run that stored tokens. A week with no tokens at all is left out.
  Weeks already in the file are never rewritten.
- **Who writes it:** the `findings` job in `weekly.yml`, every Monday, through `data-pr.sh`
  (an auto-merge data PR), from the run records on the `pipeline-data` branch.

```bash
node scripts/run-tokens.mjs --records-dir <dir> [--out <file>]   # exits 1 on an empty/missing dir
```

## `epic-blocks.json` — numbers per 10 finished epics (#5682)

The pipeline's numbers per group of 10 finished epics, because weeks can't be compared (one had
5 finished epics, another 24).

```json
{ "periods": [ { "n": 9, "from": "2026-12-15T13:45:59Z", "to": "2026-12-18T07:52:09Z",
    "epics": [5456], "reviewed": 87, "approved": 65, "failed": { "6": 15 },
    "runs": 765, "repair": 154,
    "repairBy": { "revise": 73, "fix-ci": 41, "conflict": 5, "ticket-revise": 35 },
    "sentBack": 37, "tickets": { "count": 0, "median": null },
    "stages": [ { "stage": "plan", "runs": 3, "withTokens": 0, "median": null } ],
    "tokens": null } ] }
```

- **Rule:** a finished epic is an issue labelled `epic`, closed as `completed`. From 2 Nov 2026
  00:00 UTC they are sorted by closing time, then number, and cut in groups of 10. A period runs
  from the previous `to` (excluded) to its tenth epic's closing time (included); a leftover group
  of fewer than 10 is not a period yet. `reviewed`/`approved`/`failed`/`sentBack` come from
  `first-reviews.json`; `runs`/`repair`/`repairBy`/`stages`/`tokens` from the run records (by
  `ended_at`, else `ts`). `tickets` = the median tokens of the finished tickets in the period
  that had a `work` run and whose first run started at or after 22 Dec 2026 08:00 UTC.
- A period is saved only once `first-reviews.json` was read past its `to`, and a saved period is
  **never rewritten** — its epics never count again, also when one is reopened. A number that was
  not measured is `null`, never 0. Times are compared as dates, never as text.
- **Who writes it:** the `findings` job in `weekly.yml`, every Monday, through `data-pr.sh`, with
  the new `first-reviews.json` from the local `data/loop-station-first-reviews` branch.

```bash
node scripts/epic-blocks.mjs --records-dir <dir> --first-reviews <file> [--out <file>]
# needs GH_TOKEN + GITHUB_REPOSITORY; exits 1 without writing on bad input or a failed gh call
```
