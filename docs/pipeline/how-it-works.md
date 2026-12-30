# How a ticket becomes a merged change

> Every rule, its reason and its ticket: [the pipeline rules](./rules/README.md).

Every change in this repo is built by an agent pipeline running in GitHub Actions. A human writes
the ticket and makes a few decisions; the agents plan, build, review and merge the rest. This page
walks one ticket from start to staging. Each step names the workflow (in `.github/workflows/`) and
the script (in `scripts/`) that does it. **Bold** marks the moments the owner decides, with the
exact word they reply.

## The story

1. **Start.** The owner adds the `work-this` label — the only label that starts work; other labels (`urgent`, `plan-first`, `no-plan`, `tickets:rolling`, `pipeline:v1`) only steer it.
   `label-router.yml` (its `work-this` branch) sends the issue down one of five roads, checked in
   this order:
   - 0. A ticket under an epic with no ticket-review go for itself — written by a chat, or made by
     the pipeline's split after a review sent it back (newest verdict not a go, #4958) → `scripts/ticket-review-gate.mjs` takes `work-this` off and starts
     `ticket-review.yml -f subject=<n>` for that ticket alone (#4456); on go it puts `work-this`
     back (also when it carries a leftover `delegate`; only `work-this` or `status:in-progress`
     count as already started, #4882), or, if a `Blocked-by:` ticket is still open, notes "waits for #N" and the blocker's close
     starts it if it has a yes (otherwise one question, #5805).
   - a. The issue already has `plan:approved` → straight to the build (step 4) **with the same
     approved plan** (`handoff-exec.mjs plan-build` with `orPlain`, #4953); only if no approved plan
     exists, or the ticket was reopened after it, does it build without one. To build from a
     changed ticket text, take `plan:approved` off first.
   - b. The issue is an epic (`scripts/epic-route.mjs` says `splitter`) **or** its text asks for a
     mockup first ("Hold for design sign-off", "Mockup first", "Hold for the mockup", … —
     `SIGNOFF_PATTERN` in `scripts/lib/signoff-route.mjs`, #3238/#4524) → the
     splitter, `decompose-on-issue-pidev.yml`. For an epic it writes sub-issues to
     `decompose-plan.json`, applies them with `scripts/apply-decompose-plan.mjs` (which takes the epic branch from the ticket's hidden line, else from its GitHub parent — `splitterContext` in `scripts/epic-base.mjs` — and makes a new `epic/<n>-` branch only for a ticket with no open parent epic that it splits or holds for sign-off, #4877), and
     `ticket-review.yml` reviews each ticket (`scripts/lib/ticket-verdict.mjs`). A no-go sends the
     failed tickets to `ticket-revise.yml`, which rewrites them from the review's findings
     (`scripts/ticket-revise.mjs`) and runs the review again, up to 3 rounds per ticket (per epic
     for epics without `tickets:rolling`); a no-go on the step list holds at once, with no rewrite
     (`planGate` in `scripts/lib/epic-steps.mjs`); a needs-owner verdict or round 3
     holds for the owner; when the rewrite itself needs a decision, the owner's reply on that hold
     re-runs `ticket-revise.yml` with the answer and the review runs again (#4957). For a new epic (label `tickets:rolling`, #3846) the splitter writes the
     step list plus only the first ticket; `ticket-review.yml -f subject=plan` reviews the step list
     once, and the orchestrator writes each later ticket by hand (with `step=<k>` in its pipeline
     block) and runs `gh workflow run ticket-review.yml -f epic=<E> -f subject=<n>`, which reviews
     that ticket alone against the epic branch (`scripts/epic-checkout.mjs`); when a step's ticket
     closes and the next step becomes ready (its blockers closed, no ticket yet), the issue-close job
     posts one note on the epic naming that step and these two commands (`scripts/epic-ready-pr.mjs`,
     once per step); a no-go holds only that
     ticket and the steps after it (`scripts/ticket-review-actions.mjs`, `scripts/lib/epic-steps.mjs`).
     If a step list turns out wrong, the epic is held: fix the step-list comment by hand and run
     `gh workflow run ticket-review.yml -f epic=<E> -f subject=plan`. If that edit leaves the list
     unreadable (bad JSON, or a field such as `"ticket": "#11"` instead of `11`), no ticket starts,
     the epic never counts as finished, and the next review holds the epic (`status:blocked`) naming
     the field that is wrong. To move an existing epic to
     per-ticket verdicts, add the `tickets:rolling` label; write any missing ticket by hand. A rolling
     epic counts as finished (epic→main PR, postmortem) only when every step has a closed ticket.
     An epic whose own text has a steps heading (`## Steps …`) with a numbered list also waits until
     every listed step is covered: a sub-issue marked `step=<k>` covers step k once, `step=none` and
     split tickets cover none, an unmarked sub-issue named under a listed step (`#<n>` in its
     lines) covers that step, once; one named nowhere counts as one (strike a dropped step
     through, optionally followed by 'Dropped', or close it with `/close-epic`) (#4936, #5720, #5978).
     The issue-close job finds the epic from the branch in the closed ticket's pipeline line, else
     from GitHub's parent link (nearest open parent with an `epic/<n>-*` branch, same rule as the
     worker), else the epic in the line, else the ticket's own number (`scripts/epic-ready-pr.mjs`,
     #5741).
     A step whose tickets were all closed as not planned counts as dropped: it does not hold the
     epic, but it is never counted as built, and the epic's status comment, its PR into main and its
     postmortem name it (built N, dropped M).
     For a design
     sign-off it first posts one mockup hold: **owner decides here — `ok` on the design, or what to
     change**. Nothing is planned or built before that.
   - c. `scripts/lib/plan-route.mjs` says `plan` → `work-issue-pidev.yml` in plan mode (step 2).
     That happens when the issue has `plan-first`, a `type:fix` or `workflow` label, names a
     `packages/` or pipeline path, or matches one of the `sensitivePatterns` (the auth package, a server sync file, scoped access, pairing, multi-team, team filtering). `no-plan` skips it. The rule
     lists live in `.claude/plan-routing.json`.
   - d. Anything else → `work-issue-pidev.yml` builds directly, with no plan step (step 4).
2. **Plan.** The planner posts one `<!-- pipeline-plan:v1 -->` comment on the issue, shape-checked
   by `scripts/lib/plan-shape.mjs`. A plan too big for one run may add an optional `### Split`
   that moves part of the ticket to a follow-up.
3. **Plan review.** The `plan-review` job in `on-comment.yml` (`scripts/lib/plan-verdict.mjs`)
   judges the plan. `go` → the bot adds `plan:approved` and the build starts. `needs-owner` →
   `status:blocked` plus one yes/no question: **owner answers here — any owner reply re-plans (a chat's comment re-plans only with a `**Worker:**` line); the owner's bare `ok` (typed, or relayed by a chat whose header says `owner answer`) is recorded in the ticket's `## Decisions` as "yes" and re-plans from it; a chat's status note re-plans nothing (#4531)**. `no-go` →
   a re-plan, or a hold.
4. **Build.** `label-router.yml` sees `plan:approved` → `scripts/handoff-exec.mjs` →
   (the build only gets a plan the harness bot wrote that a harness-bot `go`, or the owner's
   recorded override, followed — `planToBuild` in `scripts/lib/reviewed-plan.mjs`; plans or
   verdicts by anyone else never count, #4953) →
   `work-issue-pidev.yml` builds and opens a PR (`Closes #N`) on the epic branch
   (`scripts/epic-base.mjs`). If the worker has to ask something, it writes the question to a
   file; the step after the build posts it with `status:blocked` and, when the PR is open, a reply
   record, so the owner's first answer (typed or relayed) re-runs the worker on that PR
   (`scripts/lib/worker-question.mjs`, #4192). If the approved plan has a `### Split`, `handoff-exec.mjs` first
   files the moved part as a new ticket (`Blocked-by:` this one, same epic) and notes it on the
   issue; it starts once this one closes.
5. **Checks and build review.** `ci.yml` (the `CI Gate` check) plus `build-review.yml`
   (`scripts/build-review-pick.mjs`). The build review has three answers: `go` → the reviewer adds
   `build:approved`; when the PR still needs the owner's `ok` to merge (any `work-*` → `main` PR that is
   not incubator-only), the `go` comment says **Next:** reply `ok` to merge — an epic PR touching
   `.github/workflows/` no longer needs it (#5000); `no-go` → a `**Worker:**` revision once; the second no-go holds with
   `status:blocked` for the owner; `needs-owner` → one yes/no question on the PR and `status:blocked`
   on the issue: **owner decides here (`ok` / `not ok: …`)**. A red build → `fix-ci-on-failure.yml`.
   Its diagnosis also reads the PR previews' browser console (`scripts/preview-console.mjs`, run in a step
   before the agent; the Cloudflare token never reaches the agent).
   A draft held for visual sign-off is build-reviewed too, and gets one 👀 Ready for your ok note once its
   CI Gate is green, its screenshot is posted and the build review said go on that commit (checked after
   the go, and when the screenshot job ends, #5944, #6003 — so the owner's one `ok` merges it)
   (`scripts/lib/held-draft-ready.mjs`).
   The reviewer is given the PR's `plan-checks` table (`scripts/lib/build-review-prompt.mjs`) as the
   record of which plan tests ran and passed on that commit, and judges only whether each test aims
   at the ticket's rule.
   It is also given the outside reviewer's High findings (`scripts/lib/outside-review.mjs`, an outside
   review is no longer asked for (owner decision 2026-11-20, #4360); if one is ever posted it is still
   read, trusted only from the `qodo-code-review[bot]` app); it must
   answer each one in its verdict ("fixed in <commit>" or "not a problem because …"), and a go with an
   unanswered High finding is turned into no-go by `build-verdict.mjs`. With no outside review (paused
   or never asked) the comment says so in one line.
   The owner can also ask for changes at any time with a top-level `**Worker:** <what to change>`
   comment.
6. **Merge into the epic branch.** `automerge-epic-subpr.yml` decides it with
   `scripts/lib/pr-merge-gate.mjs` (`decideLeafMerge`, or `decideV1` on a v1 epic branch
   `epic/<n>--v1-*`) and `scripts/shared-code-hold.mjs`. The PR merges by itself once `CI Gate` is
   green and `build:approved` is on the current commit — including a PR that touches `packages/`:
   the build review stands in for the owner there. Since #5000 that includes a PR that changes
   `.github/workflows/`; the owner sees those files listed at the top of the epic PR into `main`
   (`workflowFilesFromCompare` in `scripts/epic-ready.mjs`, read once when that PR opens). Two cases
   wait for **the owner's `ok` on the PR**: a PR the build review held after two rejected rounds, and
   a PR where the build review asked a `needs-owner` question (step 5). On a v1 epic branch the workflow only
   writes the `Merge decision` check, and GitHub merges once `CI Gate` + `Merge decision` are green —
   see [the pipeline v1 guide](./README.md). A `work-*` PR straight into `main` merges on the
   owner's `ok` once the build review said go on its current commit, or when the `ok` came after the
   review's result for the newest commit that can void an `ok` (hold code `ok-waiting` otherwise, #5002);
   it merges by itself when every changed file is in the incubator stage and the build review said go
   (#3757), and an `ok` on such a PR merges at once; the merge check logs the reason.
7. **Epic → `main`.** The epic PR merges only on **the owner's `ok`**, and only when every check has
   passed (the `approve-epic` job in `on-comment.yml`, decided by
   `scripts/epic-merge-decision.mjs`); a check also red on main is not counted, and the merge note
   lists those (#4946, #5008).
8. **Staging deploy.** `deploy-apps.yml` (`scripts/deploy-detect.mjs`) deploys every app changed since the last fully successful deploy to staging
   (`scripts/await-staging.mjs` only makes a production deploy wait for staging of the same commit). Once every child of an epic is closed, no listed step is
   unfinished (`pendingDetail`, the check closing uses, #5714) and its merge is on staging, `post-test-card.yml` (`scripts/post-test-card.mjs`) posts one test card on the epic and
   sets `status:to-test`. Above the checks left for the owner, the card lists what the pipeline
   already checked: each finished child's merged PR and the first line of its last ✅ closing note.

A blocked run is resumed only by the owner's reply (the owner is a login, #4168; others' replies resume nothing) on the issue (the `resume` job in `on-comment.yml`). When the epic also has an open test card, the owner's `ok` / `not ok` answers the card unless the open question is newer than the card (`questionNewer` in `scripts/lib/reply-record.mjs`, passed by `holdFacts`); then it answers the question and `status:to-test` stays (#5977). Each reply to an open question also gets one plain line at the end of that question saying how it was read (for example "read as **yes** → re-planning with your yes", or "read as **your answer** → rewriting the ticket with it" on a ticket rewrite's question); a newer reply replaces it (the `receipt` job, `scripts/lib/reply-receipt.mjs`, #4207). An owner `ok` on a ticket, test card, epic PR or draft PR that no pipeline comment answered gets one line, ``Your `ok` did nothing here: <reason>`` (the `ok-receipt` job, `scripts/lib/ok-receipt.mjs`, #5109); an `ok` on any other ready PR gets one line from the merge sweep (what it did, or why it waits: a failed check, running checks, a conflict, the build review), unless the sweep already posted its own note (`scripts/lib/ok-sweep-answer.mjs`, #5129).

**Stale epic branch.** The owner comments `/fresh-branch` on the epic; the `fresh-branch` job in `on-comment.yml` (`scripts/fresh-epic-branch.mjs`) copies the branch to `archive/<name>` and deletes the old name (rolling the copy back if the delete is refused), finds the branch by its `epic/<N>-` name when no open ticket names it, and lists what was left on it, and the next worker run recreates it from main (`scripts/sync-epic-branch.sh`). It refuses a branch whose name does not start with `epic/<N>-` (a child epic is pointed to its parent) and refuses when it cannot list what the branch holds.

## Every workflow, by line

The table below is generated from the workflow files and the grouping in
`scripts/metrics/lines.json`. Adding or renaming a workflow without running
`node scripts/gen-pipeline-map.mjs` fails CI.

<!-- pipeline-map:start -->
<!-- GENERATED by scripts/gen-pipeline-map.mjs from .github/workflows + scripts/metrics/lines.json — do not edit by hand -->

#### tickets

| File | Name | Starts on |
| --- | --- | --- |
| [label-ready-epics.yml](../../.github/workflows/label-ready-epics.yml) | label-ready-epics | `workflow_dispatch` |
| [label-router.yml](../../.github/workflows/label-router.yml) | Label router (work-this · delegate · plan:approved · check-log) | `issues` |
| [labels.yml](../../.github/workflows/labels.yml) | Sync issue labels | `push`, `workflow_dispatch` |
| [on-issue-close.yml](../../.github/workflows/on-issue-close.yml) | On issue close | `issues`, `workflow_dispatch` |
| [routing-registry.yml](../../.github/workflows/routing-registry.yml) | routing-registry | `pull_request`, `push` |
| [ticket-review.yml](../../.github/workflows/ticket-review.yml) | Ticket review (independent reviewer — pi.dev) | `workflow_dispatch` |
| [ticket-revise.yml](../../.github/workflows/ticket-revise.yml) | Ticket revise (rewrite sent-back tickets — pi.dev) | `workflow_dispatch` |
| [warn-closes-blocked.yml](../../.github/workflows/warn-closes-blocked.yml) | Warn on a risky Closes | `pull_request` |

#### planning

| File | Name | Starts on |
| --- | --- | --- |
| [decompose-on-issue-pidev.yml](../../.github/workflows/decompose-on-issue-pidev.yml) | Decompose on issue (pi.dev variant) | `workflow_dispatch` |
| [on-comment.yml](../../.github/workflows/on-comment.yml) | On comment | `issue_comment` |
| [schedule-waves.yml](../../.github/workflows/schedule-waves.yml) | Wave scheduler | `workflow_run` |

#### building

| File | Name | Starts on |
| --- | --- | --- |
| [build-review.yml](../../.github/workflows/build-review.yml) | Build review (independent reviewer — pi.dev) | `workflow_run`, `workflow_dispatch` |
| [ci.yml](../../.github/workflows/ci.yml) | CI | `push`, `pull_request` |
| [clean-room.yml](../../.github/workflows/clean-room.yml) | Clean room | `workflow_call`, `workflow_dispatch` |
| [e2e.yml](../../.github/workflows/e2e.yml) | E2E | `push`, `pull_request`, `workflow_dispatch` |
| [guard-package-approval.yml](../../.github/workflows/guard-package-approval.yml) | Guard package-edit approval | `pull_request` |
| [migration-guard.yml](../../.github/workflows/migration-guard.yml) | Migration guard | `pull_request`, `workflow_dispatch` |
| [packages-guard.yml](../../.github/workflows/packages-guard.yml) | Packages guard | `pull_request` |
| [post-test-card.yml](../../.github/workflows/post-test-card.yml) | post-test-card | `workflow_run`, `workflow_dispatch` |
| [preview-screenshot.yml](../../.github/workflows/preview-screenshot.yml) | Preview screenshot | `workflow_run`, `workflow_dispatch` |
| [review.yml](../../.github/workflows/review.yml) | Review | `pull_request` |
| [secret-scan.yml](../../.github/workflows/secret-scan.yml) | Secret scan | `pull_request`, `push` |
| [skill-freshness-pr.yml](../../.github/workflows/skill-freshness-pr.yml) | Skill freshness (PR advisory) | `pull_request` |
| [skills-doc.yml](../../.github/workflows/skills-doc.yml) | skills-doc | `pull_request`, `push` |
| [work-issue-pidev.yml](../../.github/workflows/work-issue-pidev.yml) | Work issue (pi.dev · single-use worker) | `workflow_dispatch` |

#### fixing

| File | Name | Starts on |
| --- | --- | --- |
| [fix-ci-on-failure.yml](../../.github/workflows/fix-ci-on-failure.yml) | Fix CI on failure | `workflow_run`, `workflow_dispatch` |
| [report-failed-deploy.yml](../../.github/workflows/report-failed-deploy.yml) | Report failed post-merge deploy | `workflow_run` |
| [verify-fix-evidence.yml](../../.github/workflows/verify-fix-evidence.yml) | Verify pipeline-fix evidence | `workflow_run`, `workflow_dispatch` |

#### merging

| File | Name | Starts on |
| --- | --- | --- |
| [automerge-epic-subpr.yml](../../.github/workflows/automerge-epic-subpr.yml) | Auto-merge epic sub-PRs | `pull_request`, `check_suite`, `workflow_run`, `workflow_call`, `workflow_dispatch` |
| [handoff-sweep.yml](../../.github/workflows/handoff-sweep.yml) | Hand-off sweep (replay saved pipeline hand-offs) | `workflow_run`, `workflow_dispatch` |
| [on-pr-close.yml](../../.github/workflows/on-pr-close.yml) | On PR close | `pull_request` |
| [owner-quiz.yml](../../.github/workflows/owner-quiz.yml) | Owner quiz | `workflow_call`, `workflow_dispatch` |
| [postmortem.yml](../../.github/workflows/postmortem.yml) | Epic postmortem | `workflow_call`, `workflow_dispatch` |
| [release-waiting.yml](../../.github/workflows/release-waiting.yml) | Release waiting tickets | `workflow_call` |
| [status.yml](../../.github/workflows/status.yml) | Status | `workflow_run`, `check_suite`, `status`, `pull_request`, `issues` |

#### deploys

| File | Name | Starts on |
| --- | --- | --- |
| [db-clone.yml](../../.github/workflows/db-clone.yml) | db-clone | `workflow_dispatch` |
| [db-counts.yml](../../.github/workflows/db-counts.yml) | db-counts | `workflow_dispatch` |
| [deploy-app.yml](../../.github/workflows/deploy-app.yml) | Deploy App (reusable, Cloudflare Workers) | `workflow_call` |
| [deploy-apps.yml](../../.github/workflows/deploy-apps.yml) | Deploy Apps (Cloudflare Workers) | `push`, `pull_request`, `workflow_dispatch` |
| [deploy-docs.yml](../../.github/workflows/deploy-docs.yml) | Deploy Docs | `push`, `pull_request`, `workflow_dispatch` |
| [deploy-page-pictures.yml](../../.github/workflows/deploy-page-pictures.yml) | Deploy page-pictures Worker | `push`, `workflow_dispatch` |
| [deploy-pocs.yml](../../.github/workflows/deploy-pocs.yml) | Deploy POCs (preview) | `push`, `pull_request`, `workflow_dispatch` |
| [deploy-sandbox.yml](../../.github/workflows/deploy-sandbox.yml) | Deploy Sandbox (manual, Cloudflare Workers) | `workflow_dispatch` |
| [deploy-themes-playground.yml](../../.github/workflows/deploy-themes-playground.yml) | Deploy Themes Playground | `push`, `pull_request`, `workflow_dispatch` |
| [deploy-ticket-editor.yml](../../.github/workflows/deploy-ticket-editor.yml) | Deploy ticket-editor Worker | `push`, `workflow_dispatch` |
| [release-venue-bundle.yml](../../.github/workflows/release-venue-bundle.yml) | Release venue bundle | `workflow_dispatch`, `push` |
| [release.yml](../../.github/workflows/release.yml) | Release | `push`, `workflow_dispatch` |
| [teardown-app.yml](../../.github/workflows/teardown-app.yml) | teardown-app | `workflow_dispatch` |
| [teardown-on-removal.yml](../../.github/workflows/teardown-on-removal.yml) | teardown-on-removal | `push` |

#### scheduled

| File | Name | Starts on |
| --- | --- | --- |
| [canary.yml](../../.github/workflows/canary.yml) | Canary rig (worker pipeline) | `workflow_dispatch` |
| [docs-eval.yml](../../.github/workflows/docs-eval.yml) | Docs eval | `workflow_dispatch` |
| [eval-golden.yml](../../.github/workflows/eval-golden.yml) | Model test set | `workflow_dispatch` |
| [eval-golden-work.yml](../../.github/workflows/eval-golden-work.yml) | Model test set — the model works | `workflow_call` |
| [eval-golden-pictures.yml](../../.github/workflows/eval-golden-pictures.yml) | Model test pictures | `workflow_dispatch` |
| [housekeeping.yml](../../.github/workflows/housekeeping.yml) | housekeeping | `workflow_dispatch` |
| [job-watch.yml](../../.github/workflows/job-watch.yml) | Job watch | `workflow_run`, `schedule`, `workflow_dispatch` |
| [loop-station-inventory.yml](../../.github/workflows/loop-station-inventory.yml) | loop-station-inventory | `push`, `workflow_dispatch` |
| [loop-station-refresh.yml](../../.github/workflows/loop-station-refresh.yml) | Loop-station refresh | `push`, `workflow_dispatch` |
| [pi-key-canary.yml](../../.github/workflows/pi-key-canary.yml) | Provider key canary | `workflow_dispatch` |
| [pipeline-metrics.yml](../../.github/workflows/pipeline-metrics.yml) | Pipeline metrics (collect + roll up run history) | `workflow_dispatch` |
| [pipeline-review.yml](../../.github/workflows/pipeline-review.yml) | Pipeline review (every 10 closed epics) | `workflow_dispatch` |
| [quality-digest.yml](../../.github/workflows/quality-digest.yml) | quality-digest | `workflow_dispatch` |
| [skills-digest.yml](../../.github/workflows/skills-digest.yml) | skills-digest | `workflow_dispatch` |
| [weekly.yml](../../.github/workflows/weekly.yml) | weekly | `workflow_dispatch` |

<!-- pipeline-map:end -->
