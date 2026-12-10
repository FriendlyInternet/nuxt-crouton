# Pipeline metrics (#3679)

Workflow-run and job history, copied from the GitHub API onto the `pipeline-data` branch so it
outlives GitHub's 90-day retention, plus a weekly roll-up. Run by `.github/workflows/pipeline-metrics.yml`
**hourly** (minute 23) and by hand (`workflow_dispatch`, input `max_calls`).

## Files (on `pipeline-data`, under `metrics/`)
| Path | Content |
| --- | --- |
| `runs/<day>.jsonl` | one run row per line (day = created date, UTC). Keys: `id attempt workflow event branch sha prs created started ended status conclusion` |
| `jobs/<day>.jsonl` | one line per run: `{run_id, attempt, jobs:[{name started ended conclusion failed_step}]}` |
| `schedules/<day>.json` | `{workflow.yml: [cron…]}` read from `main` at collect time |
| `gh-calls/<day>.jsonl` | one row per `gh-calls_` artifact (day = its `created`, UTC; de-duplicated on `name`). Keys: `name run_id workflow job attempt created core graphql search other paged refused w` |
| `state.json` | fetch bookkeeping (when each day's runs were last fetched; `gh_calls_until` = newest count artifact read); the roll-up never reads it |
| `latest.json` | the roll-up (below) |

Only numbers, ids, names, branches, times and conclusions are stored — no actors, titles, commit messages or emails.

## Scripts
- `collect.mjs` — copies facts, computes nothing. Splits the day into windows until each has < 1000 runs (the list API returns at most 1000 per query). Jobs are one lookup per completed, non-skipped run, oldest day first, merged to disk every 100 lookups, so it resumes. Before the jobs it lists the `gh-calls_` artifacts from 10 min before `gh_calls_until` (stops on the call budget; a failed listing logs `collect: gh-calls listing failed:` and never stops the jobs phase) and prints `collect: gh-calls artifacts N, rows added M, calls used K` (K = calls this listing used). Covers today and yesterday by default (`--days N` for a deliberate catch-up by hand). Stops at `--max-calls` (default 1500), after `--max-minutes` (default 20), or when the remaining allowance drops under 1500 (the agent pipeline shares the App token). A call that does not answer within `--call-timeout-seconds` (default 30) stops the run like any failed call. Prints one `collect: <day> runs N, jobs M, calls used K` line per finished day and a final `::notice::` with the stop reason. The workflow publishes what was collected even when this step stops early or times out. At the end it adds its own `calls used` to the job's GitHub call count (it does not go through the wait helper).
- `rollup.mjs --data <dir>` — no network, no clock. `as_of` is the newest run in the data, so the same data gives byte-identical `latest.json`. Recompute any time: `node scripts/metrics/rollup.mjs --data <checkout of pipeline-data>`.
- `publish.mjs` — commit `metrics/` and push to `pipeline-data`, rebasing on a non-fast-forward. Up to 6 tries with no waiting; a failing rebase stops at once. If every try is refused, the error says how many times and that other runs kept writing to `pipeline-data`. Nothing is lost: the next hourly run collects the same data again.
- `lines.json` — which workflow belongs to which line (tickets, planning, building, fixing, merging, deploys, scheduled). A test requires every workflow file to be listed exactly once.

## Metrics in `latest.json` (per ISO week, Mon–Sun UTC, e.g. `2026-W46`)
- `workflows[wf]` — `runs` = success + failure + timed_out; `failed` = failure + timed_out; `rate` = failed ÷ runs. Cancelled, skipped and unfinished runs are left out.
- `jobs["wf/job"]` — the same per job, plus what happened after each failure (#4270), counted in the ISO week of the failed run:
  - `green_same_sha` — the same job on the same PR went green later on the same commit (likely a flaky check).
  - `green_new_sha` — it went green later only on a new commit (likely the PR's code was wrong — but it also covers a check fixed on `main` that forced the PR to be updated).
  - `never_green` — no later success on that PR (yet).
  - `failed_no_pr` — the run belongs to no PR, and no PR run has the same commit (push, schedule, `workflow_run`…).
  - `green_on_rerun` — a success in a kept re-run attempt (> 1) that actually ran in that attempt.
  - `failed_with_others` — at least 2 other PRs failed the same job within ±60 min, and they are at least 75% of the other PRs that ran it then (the check, or a shared base such as an epic branch, is the suspect) (#4303).
  - `failed_alone` — the rest of the PR-tied failures (the PR is the suspect).

  How to read the last two: they name suspects, not verdicts. The share rule is there because a plain count marks most CI Gate failures as "with others" — CI Gate runs on about 4 PRs an hour and ~30% of its runs fail, so two other failures in an hour is normal. Epic branches cluster for real reasons (sub-PRs re-run on the same base), so a cluster on `epic/*` branches may be a shared base, not the check. Checks that run on few PRs (the front-end review) stay "alone" when few others ran them. The constants live in `CLUSTER` in `rollup.mjs`.

  `failed` = `green_same_sha + green_new_sha + never_green + failed_no_pr` on every entry, and also `failed_with_others + failed_alone + failed_no_pr`. These are likely readings, not proof. PR identity is the head branch, or for a run with no PR the PR run with the same sha (smallest branch name if several), because `prs` is empty for most runs once the PR has merged (the collector re-reads runs later). The later success may be in a later week, so the last 7 days can still move from `never_green` to `green_*`.

  `jobs_coverage` = `eligible_runs` vs `runs_with_jobs`: the first week (data starts on the day collection began) and any day a run stopped early rest on only part of their runs; `jobs_coverage` shows the gap.
- `schedules[wf]` — `slots` = cron times in the week (UTC) that could be judged (≥2 h before `as_of`), counted from the UTC day of the workflow's first run seen. A slot is met by a `schedule` run started within 2 h after it. `missed` = unmet slots; `failed_runs` = schedule runs that ended in anything but success; `total` = both.
- `lines[line]` — summed over the line's workflows: `runs`, `failed`, `workflow_rate`, plus `schedule_total`.
- `gh_calls` — `by_week[week][workflow] = {jobs, core, graphql, search, other, paged, refused, w, total}` and `by_hour["YYYY-MM-DDTHH"] = {total, core, graphql, search, other, by_workflow}` for the newest 7 days of count rows; `total` = App calls only (`w` left out); a job's calls count in the hour its artifact was saved (when the job ended).
- `data_commit` — the last `pipeline-data` commit that touched `metrics/runs|jobs|schedules|gh-calls` (not HEAD, so rollup's own commit does not change it).

## Volume (measured 10 Nov 2026)
No backfill: history starts on the day collection began (owner, 10 Nov). Busiest day measured: 5,918 job lookups. At 0.5–2.6 s a call, a 20-minute run makes ~460–1,500 calls, so 24 hourly runs cover 11,000–36,000 lookups a day.

## Known limits
Only the latest attempt of a re-run is kept, so a same-commit retry shows as `green_on_rerun`, not `green_same_sha` (which is therefore rare); jobs carried over from an earlier attempt (they started before the attempt did) are not counted. `workflow_run` checks (preview-screenshot) run on `main` with `main`'s sha, so they can't be tied to a PR and always count as `failed_no_pr` — the tie by sha does not help them, because their sha is `main`'s; tying them needs the triggering run's sha to be collected. Crons before the first `schedules/` snapshot are assumed equal to it.

## GitHub call counts (#4776)
Every job that runs the `gh-wait` setup step counts its own GitHub calls and leaves the totals behind, so we can see which workflows use up the App's 5,000-an-hour allowance.

- **Counting** — `recordCall` in `scripts/lib/gh-wait.mjs` appends one line `{"c","t","n","p","r"}` per call to `$RUNNER_TEMP/gh-wait/calls.log`: counter (`core`, `graphql`, `search`, `other`), the first 12 hex characters of the token's SHA-256 (never the token), number of calls, `--paginate` flag, and whether the try was refused for a rate limit. Three places count: the `gh` stand-in (one line per try, plus the two probes after a refusal), the `github-script` hook `waitOnLimit` (one per HTTP try) and `waitingFetch` (one per try). `collect.mjs` adds one line with its own `calls used`. No folder → nothing written; a failed write never changes a call. Each try that waited or gave up for a limit also adds one refusal line `{"x":1,"cmd","why","k","res","probes","d","s"}` (`recordRefusal`; no count keys, so totals ignore it) — #4966.
- **Saving** — the last step of each such job, `Save GitHub call count` (`.github/actions/gh-wait/save`), sums the log with `saveCalls`, prints `::notice::GitHub calls this job (App): core N, graphql N, search N, other N (paged N, refused N); with the job's own token: N`, then one plain `gh-wait refused: <call> — <kind> limit (<GitHub's wording>), <counters> → waited N s | gave up` line per refusal (at most 20, then `… and N more`), and uploads `calls.json` as an artifact kept 3 days. Calls made with the job's own `github.token` are counted apart as `w`. Uploading uses the job's runtime token, not the App's allowance.
- **Artifact name** — `gh-calls_<workflow>_<job>_a<attempt>_c<core>_g<graphql>_s<search>_o<other>_p<paged>_r<refused>_w<w>_x<rand>`: `<workflow>` is the workflow file name without `.yml` (from `GITHUB_WORKFLOW_REF`, so a called workflow such as `deploy-app.yml` shows under its caller), `<job>` is `GITHUB_JOB` with anything outside `[A-Za-z0-9-]` turned into `-`, `<rand>` 8 random hex characters so matrix legs never share a name.
- **Reading** (#4786) — each hourly collect lists `gh-calls_` artifacts (from 10 min before `state.gh_calls_until`; first run from the start of yesterday) and writes one row per artifact to `metrics/gh-calls/<day>.jsonl`; `latest.json` adds them up under `gh_calls`.
- **Not counted** — calls by `anthropics/claude-code-action` (its own client); `status.yml` `board` (no `gh-wait` setup); the post step of `actions/create-github-app-token` that revokes the token (1 call per job); `--paginate` pages after the first (flagged as `paged`); jobs that end on a branch from before #4776; artifacts not read within their 3 days.
- **Reporting waits (#4920)** — with `report-key` set, the setup step stores only a key derived from the secret (`report.key`, mode 0600) and a per-runner `GH_WAIT_LEG`. Each wait then sends one signed POST to the status app (`GH_WAIT_STATUS_URL`, default status.pmcp.dev) before sleeping; that POST is not a GitHub call and is not counted.
