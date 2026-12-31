# Build

This part runs from the start of a build to an open or updated PR. A build makes a new PR. A revise changes a PR that is already open. Both run in one workflow, work-issue-pidev.yml. "The worker" is the AI. "The workflow" is the fixed script around it. State of the code: 8 December 2026, commit 9a5aeeb9.

## Is the ticket already taken?

Before any AI time is spent, a script checks whether the work is done or someone else has it. A refusal makes the run red on purpose and posts one calm note with the reason.

- **One run per ticket at a time.** A second run waits in line and is not cancelled. Why (code comment): #1491 got two PRs from two runs. The same double start was reported for the splitter. ([#2645](https://github.com/FriendlyInternet/nuxt-crouton/issues/2645), work-issue-pidev.yml)
- **A closed ticket is not built.** Nor is one that another PR already works on. Why: three double builds on 5 August, each closed by hand. ([#1890](https://github.com/FriendlyInternet/nuxt-crouton/issues/1890), pipeline-loop-guard.mjs)
- **A ticket whose PR merged into main is not built again, unless you reopened it after that merge.** A merge into an epic branch does not count as done. Only another branch's PR counts here, not one from the ticket's own work branch. Why: counting epic merges blocked #1791 for good, and #813 could not be redone after a reopen. ([#2027](https://github.com/FriendlyInternet/nuxt-crouton/issues/2027), [#2779](https://github.com/FriendlyInternet/nuxt-crouton/issues/2779), pipeline-loop-guard.mjs)
- **A new build is refused while the ticket's own PR is open.** A plan run may go on. Why: a fresh run wiped a fix you had asked for on PR #2976, and you then tested a build without it. ([#2990](https://github.com/FriendlyInternet/nuxt-crouton/issues/2990), pipeline-loop-guard.mjs)
- **A `status:in-progress` label younger than 90 minutes refuses the run.** An older one is seen as a dead run. No workflow adds this label today. Why (code comment): a crashed run must not lock a ticket forever. ([#1890](https://github.com/FriendlyInternet/nuxt-crouton/issues/1890), pipeline-loop-guard.mjs)
- **A revise is judged on its PR, not on the ticket.** It is refused when the PR is missing, merged or closed. The note then goes on the PR if there is one. Why: revise runs stopped here without a word on the PR. An epic ticket can also close while its PR is still open. ([#3061](https://github.com/FriendlyInternet/nuxt-crouton/issues/3061), pipeline-loop-guard.mjs)
- **If the check cannot read its facts file, the run goes on.** A failed PR lookup on a revise also lets it go on. Why (code comment): a permanently blocked worker is worse than a possible double build. (pipeline-loop-guard.mjs)

## Is there room to run?

A ticket can be parked before it starts. It gets `status:blocked`, `traffic:waiting` and a note, and starts by itself later. The parked run shows red on purpose.

- **Revises never wait.** Why (code comment): they finish work already under way. (work-issue-pidev.yml)
- **Too many runs at once: the ticket waits.** The limit is the setting `MAX_WORKERS`. It counts plans, builds and revises. No valid number means no limit. Why: a burst of tickets used up GitHub's hourly allowance. Owner decision 30 November, as recorded by a chat. ([#3403](https://github.com/FriendlyInternet/nuxt-crouton/issues/3403), traffic-control.mjs)
- **A build waits while other open pipeline work has the same `pkg:`, `app:` or `poc:` label.** Ticket numbers do not matter: ticket 10 also waits for ticket 20. Why: two tickets on one package collide at merge. ([#2786](https://github.com/FriendlyInternet/nuxt-crouton/issues/2786), traffic-control.mjs)
- **That wait only sees work with an open PR or an in-progress label.** Two tickets on one package, started minutes apart, can therefore both build. Why: no reason found. (traffic-control.mjs)
- **Work that only waits for you does not block others.** That is a draft, a blocked ticket, or a PR the build review approved on its current commit. A ticket that names it in `Blocked-by:` still waits. Why: #3547 sat parked for about 3½ hours behind a draft. Later, approved PRs held others overnight. ([#3583](https://github.com/FriendlyInternet/nuxt-crouton/issues/3583), [#4730](https://github.com/FriendlyInternet/nuxt-crouton/issues/4730), traffic-control.mjs)
- **`Unblocks: #n` lets a ticket go before #n.** Why: a fix was parked behind the very PR that needed it. ([#3280](https://github.com/FriendlyInternet/nuxt-crouton/issues/3280), traffic-control.mjs)
- **Plans skip the same-package wait.** Only the run limit holds them. Why: a plan changes no code. ([#3214](https://github.com/FriendlyInternet/nuxt-crouton/issues/3214), traffic-control.mjs)
- **`urgent` skips both waits when a run starts.** Adding it to a parked ticket does not start that ticket. It only moves to the front of the line. Why: owner decision 5 November. ([#3403](https://github.com/FriendlyInternet/nuxt-crouton/issues/3403), traffic-control.mjs)
- **A parked ticket that has an open work PR is never restarted by the waiting line.** The same goes for a ticket someone blocked again after it was parked. Why: restarts wiped PR #3192 three times in one evening. ([#3311](https://github.com/FriendlyInternet/nuxt-crouton/issues/3311), traffic-control.mjs)
- **If the facts cannot be read, the run goes on.** Why (code comment): a glitch must not block the pipeline. (work-issue-pidev.yml)

## Which branch does it build on?

The run posts one "Working this now" note with a live link, then picks the branch.

- **The ticket's hidden pipeline line decides first.** It can name an epic branch or pin main. Without it, the nearest open parent epic that has a branch is used. Otherwise main. Why: tickets attached to an epic by hand were built on main. Owner decision 6 November, in a comment. The ticket text has the opposite order. ([#3504](https://github.com/FriendlyInternet/nuxt-crouton/issues/3504), epic-base.mjs)
- **If GitHub's parent link cannot be read, the build goes on main.** Why: no reason found. (epic-base.mjs)
- **A revise uses the branch its PR targets.** If the PR and the ticket name two different epic branches, the run stops and says so. If the PR targets main, main is used without a word. Why: main was merged into PRs that belonged to an epic. ([#3072](https://github.com/FriendlyInternet/nuxt-crouton/issues/3072), resolve-base.mjs)
- **Main is merged into the epic branch before each build or revise of an epic's ticket.** On a conflict nothing is posted: the work continues on the old base, and the pipeline merges main in once the epic's pull request conflicts. Why: epic #2413 was 57 commits behind and ran old pipeline code. Why no note: it asked you to merge by hand, which the pipeline already does. ([#2475](https://github.com/FriendlyInternet/nuxt-crouton/issues/2475), [#5885](https://github.com/FriendlyInternet/nuxt-crouton/issues/5885), sync-epic-branch.sh)
- **A missing epic branch is made again from main.** Why: the branch was deleted after the first batch, and later fixes had nowhere to land. ([#2788](https://github.com/FriendlyInternet/nuxt-crouton/issues/2788), sync-epic-branch.sh)

## Which model, and how much time?

The workflow installs everything and tests the Claude login before the AI starts.

- **One file sets the model.** Builds, revises and conflict runs all use the `build` setting, today Opus 5.5. A run started by hand can name another. Why: changing models meant editing several workflows. Opus began as a trial for 10 tickets on 10 November, because only 20% of PRs passed review the first time. ([#2161](https://github.com/FriendlyInternet/nuxt-crouton/issues/2161), [#3693](https://github.com/FriendlyInternet/nuxt-crouton/issues/3693), pipeline-models.json)
- **The whole run may take 45 minutes. The AI gets what is left after setup, minus 5.** It never gets more than 40. After 6 minutes of setup it gets 34. Why: the old limit cancelled everything and lost 42 minutes of work. ([#4183](https://github.com/FriendlyInternet/nuxt-crouton/issues/4183), pi-time-budget.mjs)
- **Out of time: the work so far is saved as a draft PR.** A new PR says so, and `**Worker:** continue` resumes it. A revise that runs out of time turns its PR into a draft without that note, if it pushed something. Why: same ticket. Why no note on a revise: no reason found. ([#4183](https://github.com/FriendlyInternet/nuxt-crouton/issues/4183), pi-time-budget.mjs)
- **After a merge conflict, the second AI pass has no time limit of its own.** If the 45 minutes run out there, the saving step is skipped. Why: no reason found. (work-issue-pidev.yml)

## What is the worker told?

Every run gets a shared contract, a role text and shared checks. The rules in this step are only told, unless a bullet says a script checks them.

- **Never wait for an answer during a run.** Pick a sensible default, write down the assumption and go on. Why: a run asked a question, stopped and produced nothing. ([#1019](https://github.com/FriendlyInternet/nuxt-crouton/issues/1019), pi-operating-contract.md)
- **Ask you only when three things are true.** It is hard to undo, the answer is not in the repo, and it is really your call. Why: "never ask" left no way to handle a real owner choice. The ticket says no failure had been seen. ([#1745](https://github.com/FriendlyInternet/nuxt-crouton/issues/1745), pi-operating-contract.md)
- **Say what a hold needs: answer, action or approval.** Why: a request to apply something was announced as a question. ([#2067](https://github.com/FriendlyInternet/nuxt-crouton/issues/2067), pi-operating-contract.md)
- **Never merge, and hold with a normal comment plus `status:blocked`.** Why: the AI did not get the agent rules and put a sign-off inside a PR review. ([#1022](https://github.com/FriendlyInternet/nuxt-crouton/issues/1022), pi-operating-contract.md)
- **Do not commit and do not open a PR. The workflow does that.** Why: the AI announced the commit and then stopped. ([#1764](https://github.com/FriendlyInternet/nuxt-crouton/issues/1764), pi-operating-contract.md, complete-work.ts)
- **Workflow files may be changed, with a `Workflow-change:` line in the PR.** The contract also asks for `Closes #N` at the top. Why (prompt): you allowed it, and your approval once missed a PR without `Closes`. (pi-operating-contract.md)
- **Look for a reason not to build first.** Already done, outdated, double or wrong idea: hold and say so. For a bug, first find how it came in. Before a data model change, show the fields and hold. Why (prompt): twelve PRs shipped in one night with no question asked. (pi-operating-contract.md)
- **Tests for package logic have two opposite orders.** Rule 7 says ship the test with the code. Gate (d) says propose the test, hold, and code later. Why rule 7: five agreed tests were dropped without notice. You chose "ships with tests" for the pipeline on 24 October. ([#1885](https://github.com/FriendlyInternet/nuxt-crouton/issues/1885), [#2441](https://github.com/FriendlyInternet/nuxt-crouton/issues/2441), pi-operating-contract.md)
- **"Nothing left to do" must be said on the ticket.** First check whether the named blockers are still open. Why: silent endings paged you without a cause. ([#2104](https://github.com/FriendlyInternet/nuxt-crouton/issues/2104), pi-operating-contract.md)
- **Build one ticket, and do not split it.** Run the generator for generated code. Run the touched app's type check once. Why (prompt): the ticket is already the smallest step, and the workflow checks types later. (pi-worker.md)
- **With an approved plan, build exactly that plan.** If reality differs, stop and ask. Your override reason is added when you pushed a twice-rejected plan through. Why: bugs and package changes go through plan, review, build. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), [#3272](https://github.com/FriendlyInternet/nuxt-crouton/issues/3272), plan-held.mjs)
- **Reproduce a screen bug or staging bug before fixing it.** Why: five UI PRs in one day had no screenshot, and one wrong fix shipped. Workers could not sign in to staging before. ([#2513](https://github.com/FriendlyInternet/nuxt-crouton/issues/2513), [#2760](https://github.com/FriendlyInternet/nuxt-crouton/issues/2760), pi-worker.md)
- **A changed shared component needs no hand-made preview page.** The gallery gives a link. Why: such a page helped make one ticket take 4.5 hours and crashed on its first try. ([#2462](https://github.com/FriendlyInternet/nuxt-crouton/issues/2462), pi-worker.md)
- **Reuse an existing helper, and update the docs with the code.** Why: no reason found. (pi-worker.md)
- **List package notes that still use a removed name.** Fix them or say why not, in one comment. Why: those notes go stale through renames. ([#4052](https://github.com/FriendlyInternet/nuxt-crouton/issues/4052), doc-mentions.mjs)
- **Put decisions in scripts with a test, not in workflow files.** CI fails a new or grown workflow block over 40 lines. Why: logic inside workflows was the main untested part. ([#3452](https://github.com/FriendlyInternet/nuxt-crouton/issues/3452), workflow-inline-size.mjs)
- **An unrelated problem gets its own ticket, not a place in this PR.** Why: PRs were held for old errors elsewhere. ([#3249](https://github.com/FriendlyInternet/nuxt-crouton/issues/3249), pi-worker.md)
- **If an epic's step list is wrong, say so on the epic and stop.** Why: part of your 12 November choice to write one ticket at a time. ([#3846](https://github.com/FriendlyInternet/nuxt-crouton/issues/3846), pi-worker.md)
- **Follow the design boards when the epic has them.** They beat the ticket text. Why: no reason found. (_worker-checks.md)
- **Do not commit screenshots.** Why: they had grown to about 15 MB in the repo. ([#3351](https://github.com/FriendlyInternet/nuxt-crouton/issues/3351), _worker-checks.md)
- **Test each rule through the code that really runs, and never delete a test to get green.** A removed test needs a line in the PR. Why for the first part: no reason found. ([#3538](https://github.com/FriendlyInternet/nuxt-crouton/issues/3538), ci.yml)

## What happens while the worker works?

Small add-ons watch the AI session.

- **A worker that talks but does nothing is pushed to act.** At most 4 times in a row. Not after a time-out or usage-limit error. Why (code comment): about 96% of runs stopped after announcing the next step. ([#1764](https://github.com/FriendlyInternet/nuxt-crouton/issues/1764), complete-work.ts)
- **Before a new build stops, its own changes are checked.** The check covers code quality (Fallow), changed tests, the API reference pages, and checks that were switched off. Red goes back to the worker at most 2 times. With under 8 minutes left it is skipped. It never blocks the PR. Why: these went red in CI only after the PR was open. ([#3761](https://github.com/FriendlyInternet/nuxt-crouton/issues/3761), [#3762](https://github.com/FriendlyInternet/nuxt-crouton/issues/3762), [#4796](https://github.com/FriendlyInternet/nuxt-crouton/issues/4796), finish-check.mjs)
- **Revises and conflict runs skip that check.** Why: no reason found. (finish-check.ts)
- **The first change in each shared package tells the worker whether the ticket allows it.** It never blocks. Why: workers found out only after the push. ([#3701](https://github.com/FriendlyInternet/nuxt-crouton/issues/3701), packages-notice.ts)
- **A `.vue` file that does not compile goes back to the worker once.** Why: a PR with broken files could open without anyone noticing. ([#2182](https://github.com/FriendlyInternet/nuxt-crouton/issues/2182), verify-touched-compiles.mjs)

## How are the changes saved?

The workflow collects the changed files, commits them and pushes the branch `work-<ticket number>`.

- **Only changes that are not yet committed are collected.** If the worker commits by itself, that commit is left out. Why: no reason found for leaving it out. The workflow commits because the AI kept announcing it and stopping. Read in the code, not tried. ([#1764](https://github.com/FriendlyInternet/nuxt-crouton/issues/1764), work-issue-pidev.yml)
- **All changed files go in, except junk such as installs and build output.** With a generator run, its output gets a second commit. Without one, all files go in one commit. Why: generated collections were missing from merged PRs, and later hand-written code was labelled "generated". ([#1849](https://github.com/FriendlyInternet/nuxt-crouton/issues/1849), [#2434](https://github.com/FriendlyInternet/nuxt-crouton/issues/2434), pi-commit-plan.mjs)
- **A moved file arrives as a move: its old path is deleted in the PR.** Why: a ticket that moved `pocs/kdm` to `apps/kdm` opened a PR with both copies. ([#5290](https://github.com/FriendlyInternet/nuxt-crouton/issues/5290), porcelain-paths.mjs, work-issue-pidev.yml)
- **Work is saved even when the AI stops with an error.** On a new build, that alone does not make the PR a draft. Why (code comment): partial work should not be lost. Why no draft: no reason found. (work-issue-pidev.yml, pi-time-budget.mjs)
- **If the worker left a merge open, nothing is pushed.** The PR or ticket is told, and the run stays green. Why: 267 files from another branch landed on PR #3688 as one commit. ([#3704](https://github.com/FriendlyInternet/nuxt-crouton/issues/3704), revise-merge-guard.mjs)
- **A new build keeps what reached its base branch while the AI was working.** The work is saved on the code the AI started from. Then the newest base is merged in. If both changed the same lines, the PR opens with a conflict. Why: the AI's older files used to undo newer work. ([#4962](https://github.com/FriendlyInternet/nuxt-crouton/issues/4962), finish-base.mjs)
- **A new build overwrites the work branch.** Only the "already taken" check protects what was there. Why: no reason found. (work-issue-pidev.yml)
- **A GitHub server error on the push is tried again, up to 3 times.** Any other refused push makes a new build red. Why: no finished build should be lost to one server error. ([#3306](https://github.com/FriendlyInternet/nuxt-crouton/issues/3306), git-push-retry.mjs)

## What is checked before the PR opens?

These checks decide whether the PR is ready or a draft. Automatic merging skips drafts.

- **The types of one app are checked.** It is the first app with changed files. For a package-only change it is the first app that uses the package. With no app at all, the result is "n/a". Why: package PRs kept saying "not verified", which hid real warnings. ([#2709](https://github.com/FriendlyInternet/nuxt-crouton/issues/2709), pi-finish.mjs)
- **Only type errors in files this PR changed count against it.** Old errors get their own ticket, at most 3 new ones per run. Why: PRs were held for old errors elsewhere. ([#3249](https://github.com/FriendlyInternet/nuxt-crouton/issues/3249), preexisting-type-tickets.mjs)
- **One "Cannot find name" error makes the whole result "not verified".** That is also true when the error is in a changed file, or when there are other real errors. Why (code comment): an app that was not set up gave 37 false errors. (pi-finish.mjs)
- **A changed `.vue` file that does not compile counts as failed.** Why: package-only changes slipped through as "not verified". ([#2182](https://github.com/FriendlyInternet/nuxt-crouton/issues/2182), work-issue-pidev.yml)
- **Package code without a test counts as "test missing".** This looks at `.ts`, `.mjs` and `.js` files in packages, over the whole PR. One test file anywhere in the PR is enough. Not counted (#5508): a type declaration file; a `crouton.manifest.ts` that is plain data (no `generatorContribution`, arrow, `function` or method, before and after); and a changed file whose only changes are one-line relative `import`/`export … from` lines where just the `.ts`/`.mjs`/`.js` ending of the path differs. In doubt, a file counts. Other folders are not checked. Why: agreed tests were dropped, and later fix rounds were wrongly turned into drafts. ([#1885](https://github.com/FriendlyInternet/nuxt-crouton/issues/1885), [#3411](https://github.com/FriendlyInternet/nuxt-crouton/issues/3411), [#5508](https://github.com/FriendlyInternet/nuxt-crouton/issues/5508), pi-finish.mjs, no-test-needed.mjs)
- **A change is visual when something on screen can change.** Comments, code inside `<script>` in an existing `.vue` file, test apps in `fixtures/` and `e2e/`, and tests (a `__tests__/` folder or a `.test`/`.spec` file) do not count. The picture check uses the same rule. `app.config.ts` counts only under `ui:`. If the script cannot tell, it counts as visual. Why: PRs waited for a screen check nobody could do. ([#2780](https://github.com/FriendlyInternet/nuxt-crouton/issues/2780), [#3228](https://github.com/FriendlyInternet/nuxt-crouton/issues/3228), [#2852](https://github.com/FriendlyInternet/nuxt-crouton/issues/2852), [#6074](https://github.com/FriendlyInternet/nuxt-crouton/issues/6074), ui-touched.mjs)
- **A visual PR waits for you only when the plan or ticket says what to look at.** The "What to look at" line must name an app, a page and what you should see. Words after the page, such as "(Map tab)" or "at phone width", are allowed: the page is still read, and the words are shown after the link. Why: lines with such words were read as naming no page, so the PR was not held and its screenshot check stayed red ([#5894](https://github.com/FriendlyInternet/nuxt-crouton/issues/5894)). That app must get a preview on this PR. Otherwise it is a normal PR with a note. Why: drafts did not say what to open. ([#3531](https://github.com/FriendlyInternet/nuxt-crouton/issues/3531), signoff-surface.mjs)
- **On a revise, only the ticket is read for that line, not the plan.** A PR you already released is then not held again if only the plan had the line. A draft stays a draft. Why: no reason found. Read in the code, not tried. (pi-run.mjs, signoff-surface.mjs)
- **If the script that decides this crashes, a visual PR is held.** Why: no reason found. (signoff-surface.mjs)

## Is the PR a draft or ready?

The PR opens with a fixed text: `Closes #N`, how to test, the plan link and any needed approval lines. Right after, the worker's notes file (if it wrote one) is added under "Results from the worker". Approval lines in it are left out. Why: results the ticket asked for in the PR were sent back as missing. ([#5598](https://github.com/FriendlyInternet/nuxt-crouton/issues/5598), pr-notes.mjs)

- **Four things make it a draft.** The check failed, a package test is missing, a named page waits for your ok, or the AI ran out of time. "Not verified" does not. An open question from the worker does not either. Why: these should not land yet. ([#1885](https://github.com/FriendlyInternet/nuxt-crouton/issues/1885), [#3531](https://github.com/FriendlyInternet/nuxt-crouton/issues/3531), [#4183](https://github.com/FriendlyInternet/nuxt-crouton/issues/4183), pi-time-budget.mjs)
- **A PR held for a page also blocks its ticket.** Why (code comment): the board could not see a held draft. (work-issue-pidev.yml)
- **A revise can turn a PR into a draft, but never back to ready.** So a draft for a missing test stays a draft after the test is added. Why (code comment): releasing is your ok. ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), work-issue-pidev.yml)
- **The `Workflow-change:` line is added by the workflow when it is missing.** Why: build reviews sent back good code for missing paperwork. ([#3469](https://github.com/FriendlyInternet/nuxt-crouton/issues/3469), workflow-change-line.mjs)
- **One comment on the PR lists the facts.** Files, type check, missing test, missing screenshot and model. Why (code comment): the AI's own words are no proof. ([#1849](https://github.com/FriendlyInternet/nuxt-crouton/issues/1849), work-issue-pidev.yml)
- **When the PR ends as a draft, or any ticket is parked, the waiting line is checked again.** Why: a draft does not block others, and a finished run frees a place. ([#3583](https://github.com/FriendlyInternet/nuxt-crouton/issues/3583), [#3403](https://github.com/FriendlyInternet/nuxt-crouton/issues/3403), release-waiting.yml)

## What if the worker has a question?

The worker writes its question in a file. The workflow posts it on the ticket, mentions you and adds `status:blocked`.

- **Your answer goes back to the worker when its PR is open.** A plain typed change request works for every kind of hold, if the pipeline owns the ticket. Why: your answer "A" on #3982 was lost. ([#4192](https://github.com/FriendlyInternet/nuxt-crouton/issues/4192), worker-question.mjs, revise-route.mjs)
- **A bare `ok`, or an answer passed on by a chat, needs the question's hidden record.** That record is added only when the hold says `Needs: answer` and the ticket's own work PR is open. A chat's `**Worker:**` line works without it. Why: same ticket. ([#4192](https://github.com/FriendlyInternet/nuxt-crouton/issues/4192), worker-question.mjs)
- **A revise is not given a question file.** Its role text only says: answer a question in one PR comment. Why: no reason found. (pi-reviser.md, pi-run.mjs)

## How does a revise start?

A comment starts the worker again on the open PR, with that comment as its task.

- **On a PR, any plain comment from someone with repo access starts it.** You do not need `**Worker:**`. A chat does. An `ok`, a command, or a bot's comment does not start it. Comments sent from your own status screens count while the ticket is blocked. Why: change requests used to reach nobody. ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), [#2453](https://github.com/FriendlyInternet/nuxt-crouton/issues/2453), revise-route.mjs)
- **On a ticket, only your reply counts, and only while it is blocked.** The ticket's work PR must be open. On a ticket that is not blocked, an AI comment reader gets your text. Why for the open PR: that is the PR to change. Why for the rest: not looked up for this part. ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), comment-route.mjs)
- **It works on `work-<number>` and `epic/<number>-` PRs only.** Why for epic PRs: one that conflicted with main had no way out. ([#2875](https://github.com/FriendlyInternet/nuxt-crouton/issues/2875), revise-route.mjs)
- **A chat's action request without `**Worker:**` gets a "not sent" reply on the PR.** Other chat notes stay silent. Why: a skipped comment cost about 30 minutes. ([#2707](https://github.com/FriendlyInternet/nuxt-crouton/issues/2707), on-comment.yml)

## How is the PR brought up to date?

Before the worker edits anything, the target branch is merged into the PR.

- **A clean merge is pushed at once.** Then GitHub is asked whether it really has it. If not, the run goes red with the numbers. Why: old PRs could undo newer work. "Bring it up to date" ended in nothing, or said done while 406 commits behind. ([#2658](https://github.com/FriendlyInternet/nuxt-crouton/issues/2658), [#2941](https://github.com/FriendlyInternet/nuxt-crouton/issues/2941), [#3347](https://github.com/FriendlyInternet/nuxt-crouton/issues/3347), revise-push.mjs)
- **A conflict goes to a separate AI role that only solves the merge.** It must keep both sides. Why: nobody else may edit the PR, and you are on a phone. ([#2848](https://github.com/FriendlyInternet/nuxt-crouton/issues/2848), [#3002](https://github.com/FriendlyInternet/nuxt-crouton/issues/3002), pi-conflict-resolver.md)
- **If both sides want different things, you are asked.** The question goes on the PR and the ticket is blocked. Why: only a real clash should reach you. ([#2848](https://github.com/FriendlyInternet/nuxt-crouton/issues/2848), work-issue-pidev.yml)
- **The solution is checked before it is saved.** No conflict marks left, generated files current, and the script tests and the conflicted packages' tests pass. Packages are rebuilt first when needed. A failure pushes nothing and makes the run red. Why: check the result, do not trust the AI. ([#2848](https://github.com/FriendlyInternet/nuxt-crouton/issues/2848), conflict-resolution.mjs)
- **Database migrations are made again, never merged by hand.** Why: hand-edited ones no longer matched the data model. Later, one was lost because packages were not rebuilt first. ([#4320](https://github.com/FriendlyInternet/nuxt-crouton/issues/4320), [#4487](https://github.com/FriendlyInternet/nuxt-crouton/issues/4487), conflict-resolution.mjs)
- **It must be saved as a real merge.** Why: a flat copy never clears the conflict. ([#2914](https://github.com/FriendlyInternet/nuxt-crouton/issues/2914), work-issue-pidev.yml)
- **Your own request runs after that, as a second pass.** Why: merge and request must be separate commits. A worker had said "fixed" while only the merge was pushed. ([#3775](https://github.com/FriendlyInternet/nuxt-crouton/issues/3775), work-issue-pidev.yml)

## When does a revise count as done?

The workflow looks at what reached the PR, not at what the AI says. You get a note with the result.

- **A new commit counts.** It goes on top of the PR. It is pushed only if nobody else changed the PR meanwhile. A refused push is explained on the PR, and the run goes red. Why: a refused push was wrongly reported as "the PR changed". ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), [#3347](https://github.com/FriendlyInternet/nuxt-crouton/issues/3347), revise-push.mjs)
- **The target branch must be inside the PR before the commit is added.** If it moved and now conflicts, the change is not pushed and you are told. Why: the target's files showed up as the PR's own. ([#2883](https://github.com/FriendlyInternet/nuxt-crouton/issues/2883), revise-base.mjs)
- **A changed PR description counts.** It starts a new build review only if the last verdict was a first no-go. Why: such a fix was never reviewed again and paged you by mistake. ([#3432](https://github.com/FriendlyInternet/nuxt-crouton/issues/3432), revise-outcome.mjs)
- **An answer without a commit counts only if the PR was already up to date.** If the PR was behind, your question is reported as "your change was not made", even when it was answered. Why: the "fixed" case above. The ticket is about changes, not questions. ([#3775](https://github.com/FriendlyInternet/nuxt-crouton/issues/3775), revise-outcome.mjs)
- **An AI error in the second pass after a conflict counts as failed.** In a normal revise an AI error is not checked, so a partial commit counts as done. Why for the first: an AI crash is not your comment's fault. Why for the second: no reason found. ([#3775](https://github.com/FriendlyInternet/nuxt-crouton/issues/3775), revise-outcome.mjs)
- **Nothing at all: a note on the PR and a red run.** Why: the old route said "resumed" and changed nothing. ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), revise-outcome.mjs)

## When does a run go red with "produced nothing"?

The last check looks for a real result from this run. Without one you are mentioned on the ticket, with the likely cause.

- **Any of these counts as a result.** A PR newly linked to the ticket, a new commit on its work branch, a blocked ticket with a new comment, a closed ticket, new sub-tickets, or progress on a sub-ticket. Why: an old linked PR once made an empty run green, and later a run that did push was reported as empty. ([#1019](https://github.com/FriendlyInternet/nuxt-crouton/issues/1019), [#3219](https://github.com/FriendlyInternet/nuxt-crouton/issues/3219), run-deliverable.mjs)
- **An answer the worker posted is not "nothing" either.** A new comment from the worker itself counts, but workflow notes and the edited flow checklist do not, and neither does any answer when the finish step failed. Why: the ping came 17 seconds after an investigation answer. ([#5123](https://github.com/FriendlyInternet/nuxt-crouton/issues/5123), run-deliverable.mjs)
- **Revise and conflict results already explained on the PR do not page you again.** A failed one is still red. Why (code comment): a second alarm on the ticket would be false. (artifact-gate.mjs)
- **The message names the cause it can find.** Workflow failure after a push, cancelled, out of time, no credit, AI error, or "nothing left to do". Otherwise it says no known cause matched. Why (code comment): it used to blame the ticket. If the cause is only "nothing left to do" or no known cause, and another run of the same kind on the ticket was still running when this one was queued, or succeeded up to 30 minutes before it started, there is no ping: the run passes with "another run is already working this ticket". A real cause still pings. Why: a queued duplicate run paged you on #5042. ([#2104](https://github.com/FriendlyInternet/nuxt-crouton/issues/2104), [#4183](https://github.com/FriendlyInternet/nuxt-crouton/issues/4183), [#5123](https://github.com/FriendlyInternet/nuxt-crouton/issues/5123), artifact-gate.mjs)
- **The AI's session record is kept for 3 days, with secrets removed.** Also after a failure. Why: a run killed after 42 minutes left nothing to learn from. ([#4161](https://github.com/FriendlyInternet/nuxt-crouton/issues/4161), pi-session-redact.mjs)
