# Guidelines, scheduled jobs, settings

This part lists the written rules about how work is done, and whether something enforces each one. After that comes everything beside the main path. "Only told" means it is written down and no script, check or AI reviewer looks at it. "Stated" means the rule file itself gives the reason.

## Before any work: the ticket

Every piece of work starts as a ticket. Chats are guarded by hooks: small scripts that can refuse a chat's action.

- **Open the ticket before writing code.** Pipeline runs always start from a ticket. For chats it is only told, with a reminder at the start. No check asks whether a PR has a ticket. Why (stated): the ticket is the unit of work. (AGENTS.md, session-start.sh)
- **Search for an existing ticket first.** A hook refuses a new ticket without a `Dedup-checked:` line. It cannot see whether the search really happened, and it only sees the GitHub connector, not the `gh` command. Why: duplicate epics, and outdated work that still got built. ([#297](https://github.com/FriendlyInternet/nuxt-crouton/issues/297), require-issue-dedup.mjs)
- **Look for reasons not to build it.** Already done, duplicate, wrong idea, cheaper way? Told to chats and the worker. The ticket review also checks assumptions and over-engineering. Why: same epic. ([#297](https://github.com/FriendlyInternet/nuxt-crouton/issues/297), pi-operating-contract.md)
- **An epic needs "How to test" steps.** The same hook refuses an epic without them, because they become your test card. For other tickets the section itself is only told; if it is there, the AI reviews read it. ([#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519))
- **Titles are plain sentences, at most 140 characters, no area prefix.** The ticket review suggests a better title, and a script renames an approved ticket before it starts. A title never fails a review. Why: PR titles copied from tickets made the changelog read like a commit log. ([#4353](https://github.com/FriendlyInternet/nuxt-crouton/issues/4353), title-rule.mjs)
- **How a ticket is written.** A hypothesis first, then a part for humans and a part for agents, plus what was considered and rejected. Only told. Why (stated): the rejected options stop the same discussion coming back. Hypothesis: no reason found.
- **Labels and status.** A real component, one type, status set when work starts, and a label for each new app or package. Only told; the housekeeping report lists mistakes. Why: no reason found.
- **Chores that repeat never go under an epic. Work for a person is its own assigned ticket.** Only told. Why (stated, for chores): a ticket that never closes keeps the epic open.
- **Write tickets one at a time.** The pipeline enforces it for epics with a rolling step list. For chats it is only told. Why: later tickets described code that did not exist yet, so whole epics got stuck in review. ([#3846](https://github.com/FriendlyInternet/nuxt-crouton/issues/3846))
- **Split limits: 6 tickets per split, 3 levels deep.** A script enforces both. Why (code): more than 6 means "slices too thin". (apply-decompose-plan.mjs)

## Who does what: chats plan, the pipeline builds

A chat writes the ticket, hands it over and follows up. The pipeline writes the code.

- **A chat never commits, pushes or merges.** Only told. No hook blocks `git commit` or `git push`. GitHub does refuse a direct push to main. Why: every change should go through the pipeline, where it can be seen. The ticket left a guard for later, "if the rule alone doesn't hold". ([#2785](https://github.com/FriendlyInternet/nuxt-crouton/issues/2785))
- **People use one start label: `work-this`.** The `delegate` labels only work when the pipeline's own bot adds them. Enforced by script. Why: four labels could start work, each with other rules. ([#3208](https://github.com/FriendlyInternet/nuxt-crouton/issues/3208), pipeline-loop-guard.mjs)
- **A chat claims what it drives.** A hook refuses to start, unblock or rework a ticket another chat claimed. A ticket that still waits may get `work-this`: that is its yes, and it starts when its blockers close ([#5828](https://github.com/FriendlyInternet/nuxt-crouton/issues/5828)). A claim ends on close, on release, or after 24 hours of silence. If GitHub cannot be reached, the hook lets it through. Why: one chat started tickets another chat was driving. ([#3996](https://github.com/FriendlyInternet/nuxt-crouton/issues/3996), require-unclaimed.mjs)
- **A ticket already being built cannot be moved under an epic by another chat.** Same hook. Why: three started tickets were moved on 23 November. ([#4517](https://github.com/FriendlyInternet/nuxt-crouton/issues/4517))
- **Each chat has its own color, and you say yes first.** Without it, the hook refuses claims, starts and comments with the chat header. Why: two chats must never have the same color. ([#4627](https://github.com/FriendlyInternet/nuxt-crouton/issues/4627), [#4668](https://github.com/FriendlyInternet/nuxt-crouton/issues/4668))
- **A chat asks for changes with a bold "Worker:" line.** That starts the worker again. Why: a chat's change request was ignored before. ([#2453](https://github.com/FriendlyInternet/nuxt-crouton/issues/2453), revise-route.mjs)
- **Read the ticket and the git state first. Stop after each task so you can clear the chat.** Only told. Why (stated, for reading first): a fresh agent must be able to continue.

## Shared code, new apps and stages

A stage says how strict the rules are for a folder: `pocs/` is for trying, `apps/` is launched, `packages/` is shared.

- **No edit in `packages/` without your yes.** A hook blocks a chat's edit tools. It does not see edits made with a shell command. The pipeline worker is told, never blocked. Why (stated): a package change reaches every app. (gate-package-edits.sh)
- **A PR into main that touches `packages/` must say it is approved.** A label, a body line or a linked package ticket is enough; otherwise this check is red. PRs into an epic branch are not checked. Why: catch changes on the way to main. ([#1611](https://github.com/FriendlyInternet/nuxt-crouton/issues/1611), packages-guard.yml)
- **One approval can cover a whole epic, and the approval file is never committed.** A check fails a PR into main that contains it. Why: no repeated questions, and no "gate off" file leaking to main. ([#350](https://github.com/FriendlyInternet/nuxt-crouton/issues/350))
- **Code moves from try-out to app to package, in that order.** A try-out may use a package but not add to one. Only told. When a try-out becomes a package, its tests are written then: only told. Why (stated): unproven code would reach every app.
- **What the stage settings really do.** They help pick which CI jobs run, let PRs that only touch `pocs/` merge without your `ok`, and are read by the changelog script for graduated apps. No script in the pipeline reads the settings for required gates or protected edits. ([#3757](https://github.com/FriendlyInternet/nuxt-crouton/issues/3757), ci-detect.mjs, pr-merge-gate.mjs)
- **New apps start in `pocs/` with a safe install line.** Only told. All apps in `apps/` have the line today. Why (stated): one bad install line stops the deploy of every other app.
- **Deploys go to staging. Production only when you ask.** Production deploys are started by hand. Why: a routine "deploy this" must never reach production. ([#318](https://github.com/FriendlyInternet/nuxt-crouton/issues/318)) The docs site is the exception: it has one environment and goes live on merge.

## Writing the code

- **Keep it simple and look for something existing first.** VueUse, Nuxt UI, open source. The plan, ticket and build reviews (AI) look at hacks, size or scope. Checking first is only told. Why (stated): clarity over ceremony.
- **Write the test first for logic in `packages/`.** A chat should agree on the test with you. In the pipeline, package logic without any test file makes the PR a draft. The build review also fails a missing test. Why: fewer wrong things built, and a clear "done". ([#774](https://github.com/FriendlyInternet/nuxt-crouton/issues/774), pi-finish.mjs)
- **Remove what you leave unused.** The build review checks it. The script made for it, lean-check, is started by no workflow, and the live worker prompt does not name it. Why: a removed button left a dead page and text behind. ([#2190](https://github.com/FriendlyInternet/nuxt-crouton/issues/2190), build-reviewer.md)
- **A changed package endpoint goes into each app's smoke test.** The build review fails a PR that skips this without saying why. Why (stated): a smoke test of one route stays green while the changed one is broken.
- **Type check, code audit and a quality pass before committing.** CI runs the first two. It checks all 30 packages. For the quality pass, an AI adviser runs on ready PRs into main and never blocks on what it finds. Why (stated): catch in the session what the PR would catch.
- **A changed dependency needs an updated lockfile.** Installs that demand a matching lockfile fail otherwise. Why: it broke a deploy. ([#614](https://github.com/FriendlyInternet/nuxt-crouton/issues/614))
- **Update the docs that belong to a change.** The build review checks the table in CLAUDE.md. CI also checks several generated docs. No workflow checks the package catalog; I ran it and it is up to date. A change to what the pipeline does also changes its bullet in `docs/pipeline/rules/`, through a row in that table. A test checks that every file a rule names exists. ([#4975](https://github.com/FriendlyInternet/nuxt-crouton/issues/4975), pipeline-rules.test.mjs) Why: no reason found.
- **Small commits, one subject, through the commit skill, never `git add .`.** Only told. In the pipeline the workflow itself commits the worker's files. Why (stated): later bug research needs small commits with a clear reason.
- **Screenshots go in `screenshots/`.** Only told. Why (stated): the folder stays out of commits.
- **Dependencies are updated by hand, no bot.** Only told. Why: no reason found in the rule files.
- **Use the Nuxt helper first, then Context7. Run independent steps together. Keep a checklist for 3 or more steps. Note ideas for new helper tools.** Only told. Why: no reason found.
- **Check before saying a tool is missing.** A browser is already installed, and preview errors can be read without asking you. Only told. Why (stated): a claimed limit is often smaller than it sounds.
- **Coding rules, not about the process.** Composition API, Nuxt UI 4 names and pop-up pattern, `useState` instead of Pinia, error format, `{ data, error }`, database setting, optional packages through `hasApp()`, hover and motion in UI. The frontend review covers the Nuxt UI part. CI tests block one risky cache rule. The rest is only told.

## Asking you, and your ok

- **Four moments to get a yes: data model, look, test, code.** The worker is told to stop for the data model and the test. Scripts hold visual changes. Code goes to the AI build review. Why (stated): AI output is never certain, so a person decides before the expensive step.
- **Only an `ok` reply continues held work.** `lgtm` and `approve` also count. `not ok: ...` asks for a change. Enforced by scripts. (approval.mjs)
- **Done means signed off, not "the build is green".** A hook refuses to mark a try-out's behaviour as settled without a sign-off. Why (stated): green builds and deploy links were all true while the work was wrong.
- **Ask you only if three things are true.** It is hard to undo, the answer cannot be found, and it is really your choice. Otherwise decide and write it in the epic's Decisions log. Only told, also to the worker. Why (stated): asking everything stalls you, never asking ships wrong guesses.
- **Ask in a comment and stop; never wait inside a run.** A run that asked and stopped counts as a success. The comment must be enough for a fresh agent, and work is pushed first. Why: nobody is listening during a run, and the next agent remembers nothing. ([#1745](https://github.com/FriendlyInternet/nuxt-crouton/issues/1745), artifact-gate.mjs)
- **A comment to you is short and typed.** At most 700 characters and 10 lines visible; the rest is folded. A mention only when you must act. A hook enforces it, only for chat comments through the connector. Why: every ping cost you a full read. ([#2081](https://github.com/FriendlyInternet/nuxt-crouton/issues/2081), owner-brief.mjs)
- **Agent comments say who wrote them.** A robot line with chat color and id, checked by a hook on the same route. Why (code comment): they post from your account.
- **A chat may not ask you to look at a closed PR.** A hook refuses it. Why: it happened on 6 August. ([#2111](https://github.com/FriendlyInternet/nuxt-crouton/issues/2111))
- **Plain language, one choice at the end, full links.** Only told. Why (stated): you read fast, on a phone.

## Bugs, merging and closing

- **For a bug, first find when and how it came in.** The planner must do it and the plan review tests the cause itself. For chats, and bugs built without a plan, it is only told. Why (stated): a quick fix can "repair" code that was never broken.
- **Reproduce a bug where it happens before fixing it.** Say how far you tested: unit, local, deployed or real phone. The worker is told to reproduce staging bugs on staging. No script checks it. Why (stated): each blind fix costs a deploy.
- **Work reaches main through a PR.** GitHub enforces it, together with two green checks: CI Gate and E2E Gate. Nobody has a bypass. Why: red must never merge into main. ([#3490](https://github.com/FriendlyInternet/nuxt-crouton/issues/3490))
- **Keep the commits, do not squash.** GitHub has squash switched off. Every pipeline merge is a merge commit. Rebase is still allowed. Why (stated): easier bug research later.
- **Move PRs that build on a branch before deleting that branch.** Only told. Why (stated): on 10 July GitHub closed two PRs that way.
- **`Closes` only for your own ticket; an epic PR uses `Refs`.** A check warns and never blocks. Why: a blocked ticket was closed while you were replying, and an epic closed before its postmortem. ([#1253](https://github.com/FriendlyInternet/nuxt-crouton/issues/1253), [#1690](https://github.com/FriendlyInternet/nuxt-crouton/issues/1690))
- **An epic closes after merge, test card and postmortem.** Scripts do this, with the exceptions above. Since 8 Dec an epic with a numbered steps list also waits for all its steps. Why: the last hand-typed step kept finished epics open, and the postmortem should improve the next one. ([#3012](https://github.com/FriendlyInternet/nuxt-crouton/issues/3012), [#403](https://github.com/FriendlyInternet/nuxt-crouton/issues/403), [#4936](https://github.com/FriendlyInternet/nuxt-crouton/issues/4936))
- **A claimed result needs evidence, and failures are recorded too.** Only told. Why (stated): a claim that ignores counter-evidence is not proof.
- **Test a new check on the real repo, and ask if it can pass while doing nothing.** Only told. Why (stated): a new check passed its tests but would have refused four good files ([#1957](https://github.com/FriendlyInternet/nuxt-crouton/issues/1957)).
- **Keep AGENTS.md free of tool names, and keep it in step with the skills.** A check only looks whether each skill and agent has its layer tag. The rest is only told. Why: another team should be able to use the method. ([#952](https://github.com/FriendlyInternet/nuxt-crouton/issues/952))

## Rules for pipeline agents

These are in `.claude/agents/CLAUDE.md`.

- **Show the result, do not describe it.** A script turns a build or split run red if it left nothing behind. Why: a run said "done", had made nothing and was green. ([#461](https://github.com/FriendlyInternet/nuxt-crouton/issues/461))
- **No work "in the background", and no handing over by label in the old flow.** The old flow is told this. The live flow does hand over by label, guarded by a script. Why (stated): an agent stopped while it thought a helper was still working ([#455](https://github.com/FriendlyInternet/nuxt-crouton/issues/455)), and tickets labelled by the wrong bot were refused ([#457](https://github.com/FriendlyInternet/nuxt-crouton/issues/457)).
- **The worker's basic rules are in one file.** Scripts paste it into its prompt. Why: the worker never saw the agent rules. ([#1022](https://github.com/FriendlyInternet/nuxt-crouton/issues/1022))
- **One branch per epic, reused when started again. A ticket under an epic uses that branch.** Enforced by scripts; since 8 Dec such a ticket can also use main. Why: later tickets rebuilt earlier work, and a restart made a second branch. ([#349](https://github.com/FriendlyInternet/nuxt-crouton/issues/349), [#611](https://github.com/FriendlyInternet/nuxt-crouton/issues/611), [#4877](https://github.com/FriendlyInternet/nuxt-crouton/issues/4877))
- **Save all tickets before the first build.** In the live flow a script creates them and separate runs build them. Why: one slow build could lose everything. ([#612](https://github.com/FriendlyInternet/nuxt-crouton/issues/612))
- **Stop when something another ticket should make is missing.** Only told. Why: agents built the same package twice. ([#352](https://github.com/FriendlyInternet/nuxt-crouton/issues/352))
- **Each helper works in its own copy: one ticket, one branch, one PR.** In the live flow each ticket has its own run. Why (stated): parallel work must not collide.
- **Rules for workflows that run Claude directly.** Seven settings, among them an API key and a list of allowed bots. No script checks the list. Why (stated): each one went wrong before ([#429](https://github.com/FriendlyInternet/nuxt-crouton/issues/429), [#3119](https://github.com/FriendlyInternet/nuxt-crouton/issues/3119), [#1037](https://github.com/FriendlyInternet/nuxt-crouton/issues/1037)).
- **A new agent gets a file, few tools and a row in the table.** A check only compares models. Why: no reason found.
- **Setting up pi tries the extension install again when npm fails for a moment.** Up to four tries, waiting 30, 60, then 120 seconds, and only when pi says "failed to install". A missing claude-bridge with no failed install still stops at once. Why: a package not yet downloadable on npm stopped two runs on 21 Dec, one for over 8 hours. ([#5529](https://github.com/FriendlyInternet/nuxt-crouton/issues/5529), setup-pi/check-bridge.sh) The test set alone can switch off the two Claude checks (`claude-preflight: false`) for a candidate with its own key; every other job keeps them. ([#5866](https://github.com/FriendlyInternet/nuxt-crouton/issues/5866))

## Which model does what

One file sets the models, `.claude/pipeline-models.json`. A check fails a workflow that names its own model. Why: models were set in several places and drifted apart. ([#2161](https://github.com/FriendlyInternet/nuxt-crouton/issues/2161))

- **Opus 5.5: planning, splitting, building, the gating reviews and CI diagnosis.** Also the owner quiz, postmortem, frontend review and the CI retry on a stronger model. Why for splitting: tickets were sent back far more often than passed ([#3670](https://github.com/FriendlyInternet/nuxt-crouton/issues/3670)).
- **Building on Opus was a trial for 10 tickets, from 10 November.** It is still on. Nothing counts the tickets. Why: only 20% of PRs passed review the first time. ([#3693](https://github.com/FriendlyInternet/nuxt-crouton/issues/3693))
- **Sonnet 5.5: CI fixes, reading your comments, security and simplify advice, the weekly adviser.** Why: no reason found beyond "most work".
- **Haiku 4.5: accessibility advice.** Why: no reason found.
- **Outside the file:** the key check uses Haiku 4.5.

## Scheduled jobs

The status app has a clock that ticks every 10 minutes and starts 11 jobs. No clock job has its own timer. The one exception is the job watch (below): it must still run when the clock stops. A missed moment is skipped. The staging deploy switches the clock on. Why: GitHub ran only 26 of about 180 planned runs. ([#4133](https://github.com/FriendlyInternet/nuxt-crouton/issues/4133), clock-jobs.ts) Times are UTC.

A clock job whose real work failed ends red after delivering what it could: the adviser's AI, the housekeeping drift report, a refused digest mail or no digest, the pipeline review without a report. Why: the weekly advice failed four times behind a green run, and the job watch only sees red. ([#5756](https://github.com/FriendlyInternet/nuxt-crouton/issues/5756))

- **Every hour, :17: merge check.** PRs where something changed; all of them at least every 6 hours. Why: your `ok` once waited for hours. ([#3361](https://github.com/FriendlyInternet/nuxt-crouton/issues/3361))
- **Every hour, :23: pipeline numbers.** Saves the run history. Why: GitHub deletes it after 90 days. ([#3679](https://github.com/FriendlyInternet/nuxt-crouton/issues/3679))
- **Every hour, :41: hand-over retry.** Also after each CI run. Red if something waits over 24 hours. Why: GitHub's limit stopped hand-overs for good. ([#3306](https://github.com/FriendlyInternet/nuxt-crouton/issues/3306))
- **Every hour, :53: key check.** Asks Claude on the subscription for one word and calls the paid API key. One mail when the plan limit is reached or close (with the reset time), or a key is empty or broken; no mail while nothing changes. Why: the weekly limit stopped the pipeline on 18 Dec and the daily check, which only tested the API key, said OK for three days. ([#1327](https://github.com/FriendlyInternet/nuxt-crouton/issues/1327), [#5503](https://github.com/FriendlyInternet/nuxt-crouton/issues/5503))
- **Daily 04:00: full end-to-end tests.** Why (code comment): the smaller selection per PR could hide a break. ([#622](https://github.com/FriendlyInternet/nuxt-crouton/issues/622))
- **Daily 05:00: ready-to-close label.** Epics that are ready to close get a label. That is only written if a repo setting is on. Why: finished epics stayed open. ([#763](https://github.com/FriendlyInternet/nuxt-crouton/issues/763)) The daily epics mail at this time was removed on your word of 26 Dec 2026 ([#5845](https://github.com/FriendlyInternet/nuxt-crouton/issues/5845)).
- **Daily 06:00: housekeeping report.** Goes to one standing ticket and changes nothing. Why: find old branches and stuck tickets. ([#633](https://github.com/FriendlyInternet/nuxt-crouton/issues/633))
- **Daily 06:45: pipeline review.** Opens a review ticket after every 10 closed epics. Proposals become tickets only after your `ok`. ([#3254](https://github.com/FriendlyInternet/nuxt-crouton/issues/3254))
- **Monday 06:30: quality numbers.** Made into a file that no workflow reads; the pipeline review collects its own. ([#3063](https://github.com/FriendlyInternet/nuxt-crouton/issues/3063))
- **Monday 06:30: weekly chores.** Usage numbers, findings, the adviser, and cleaning merged branches (a dry run unless a repo setting is on). ([#2892](https://github.com/FriendlyInternet/nuxt-crouton/issues/2892)) On 7 December the adviser's AI was refused: "initiated by non-human actor". The raw findings were posted instead, and the run was green. The step now allows the pipeline bot ([#5145](https://github.com/FriendlyInternet/nuxt-crouton/issues/5145)). Since [#5756](https://github.com/FriendlyInternet/nuxt-crouton/issues/5756) a failed adviser still posts the raw findings, then ends the run red.
- **First of the month, 05:00: skills email.** Why: notice unused or extra skills. ([#838](https://github.com/FriendlyInternet/nuxt-crouton/issues/838))
- **The same clock refreshes the status app's inbox.** Every half hour, or when something changed on GitHub.
- **Job watch: after every key check, and daily 09:40 on GitHub's own timer.** One mail when a scheduled job breaks (two failed runs in a row, or the last run for jobs that work only on some days, or no run for its period plus 2 hours), one mail when the clock stops; silent while all works; the standing ticket closes when all is well. Why: the weekly advice failed four Mondays with nobody told. ([#5755](https://github.com/FriendlyInternet/nuxt-crouton/issues/5755), job-watch.mjs)

## Started by hand, or beside the path

- **Canary: five test tickets with a known result.** By hand only, because each costs a real worker run. Why: pipeline faults only showed on real tickets. ([#1878](https://github.com/FriendlyInternet/nuxt-crouton/issues/1878))
- **Copy a database, or count its rows.** Copying into production needs the database name typed. Counting changes nothing. Why (code comment): usable from your phone. ([#382](https://github.com/FriendlyInternet/nuxt-crouton/issues/382), [#384](https://github.com/FriendlyInternet/nuxt-crouton/issues/384))
- **Remove an app.** By hand, dry run first; production needs a typed name. ([#618](https://github.com/FriendlyInternet/nuxt-crouton/issues/618)) When a merge deletes an app's folder, its staging parts are removed by themselves, after a database export. Production of `apps/` is never touched. ([#2865](https://github.com/FriendlyInternet/nuxt-crouton/issues/2865))
- **Till bundle release.** By hand or with a `venue-*` tag. Why (code comment): a small till computer cannot build it. ([#804](https://github.com/FriendlyInternet/nuxt-crouton/issues/804))
- **Clean room.** Runs before every release, or by hand. It installs crouton in an empty folder the way a newcomer would, once with the repo's pnpm and once with pnpm 12, signs one user up, generates one collection and checks its number, date and yes/no columns, and checks that a misspelled field type is refused, then starts the app again, and once more from a clean production build, and checks the login page each time. Why: a missing file in a package only shows outside this repo, and a missing field-type file once made every column text for npm users. A NuxtHub schema file left out of the app once broke the first start after generating ([#5597](https://github.com/FriendlyInternet/nuxt-crouton/issues/5597)). ([#3394](https://github.com/FriendlyInternet/nuxt-crouton/issues/3394), [#5536](https://github.com/FriendlyInternet/nuxt-crouton/issues/5536), [#5624](https://github.com/FriendlyInternet/nuxt-crouton/issues/5624), clean-room.yml)
- **Model test set: the model's job gets one key, and nothing is uploaded until a check finds no key in it.** The key is picked from the candidate before the machine starts; every upload has the key removed and is checked again, and a symlink or a leftover key stops the upload. Why: a key a job uses can be read from that machine's memory, and anyone signed in can download what a run uploads. It stops accidents, not a model that attacks on purpose. ([#5838](https://github.com/FriendlyInternet/nuxt-crouton/issues/5838), eval-golden-work.yml) A Mistral candidate gets only `MISTRAL_API_KEY`; when the candidate's key is not saved, the model's job stops within a minute and names the secret to save. ([#5866](https://github.com/FriendlyInternet/nuxt-crouton/issues/5866)) In the site tasks (`page-edit` and the three layout tasks, [#6018](https://github.com/FriendlyInternet/nuxt-crouton/issues/6018)) the model gets only a fresh test site's page tools (no shell); the site's token is made on the machine and is removed and checked like the key. ([#5972](https://github.com/FriendlyInternet/nuxt-crouton/issues/5972))
- **Model test set: the answer keys are removed from the model's copy, and a model that reads one anyway fails.** Answer keys live in `scripts/eval-golden/answers/`, each carrying a marker line; before the model starts the folder and the git history are removed from its copy, and the score job fails a row with "read the answers" when the marker is in the model's record or output. A `leak-selftest` task proves the search works. Why: the repo is public and the model has a shell; this catches a model that looks, it does not stop one that downloads on purpose. ([#5909](https://github.com/FriendlyInternet/nuxt-crouton/issues/5909), eval-golden-work.yml)
- **Other deploys.** Sandboxes by hand; docs, themes and the ticket editor on a change or by hand.
- **Status comment.** One updated comment per pipeline PR and one line on the epic. Why: see the state without reading logs. ([#337](https://github.com/FriendlyInternet/nuxt-crouton/issues/337) · [#5306](https://github.com/FriendlyInternet/nuxt-crouton/issues/5306) dropped the board)
- **Fix tickets with an evidence line close by themselves.** Only when a real worker run shows that evidence. ([#2657](https://github.com/FriendlyInternet/nuxt-crouton/issues/2657))
- **Small helpers.** Label sync, model and skills checks, a note when a skill may be outdated, a size count of the agent instructions ([#927](https://github.com/FriendlyInternet/nuxt-crouton/issues/927)).

## Run records

- **Seven agent workflows write what each run produced, or "nothing".** Why: a green run may have done nothing. ([#3251](https://github.com/FriendlyInternet/nuxt-crouton/issues/3251), record-run.mjs) Build, plan, revise, split, build review, ticket review, ticket rewrite and plan review runs also store how many tokens they used (input, output, cache read, cache write); `node scripts/token-totals.mjs --records-dir <dir>` adds them up per day and step. ([#5478](https://github.com/FriendlyInternet/nuxt-crouton/issues/5478), [#5503](https://github.com/FriendlyInternet/nuxt-crouton/issues/5503)) Every Monday `weekly.yml` saves, per 10 finished epics, the runs, the repair runs by step, and the tokens per finished ticket, in `writeups/loop-station/epic-blocks.json` (`scripts/epic-blocks.mjs`). ([#5682](https://github.com/FriendlyInternet/nuxt-crouton/issues/5682))
- **A ticket rewrite counts as an edit, not "nothing".** Its note on the epic carries `<!-- ticket-rewrite:<n>,… -->`; the record shows `produced: ["edit"]` and the rewritten tickets in `produced_refs`. Why: 60 of 64 rewrite runs read as "nothing" and skewed the postmortem numbers. ([#5122](https://github.com/FriendlyInternet/nuxt-crouton/issues/5122), run-outcome.mjs)
- **Stored on a separate branch, `pipeline-data`.** Run records, plan rounds, hourly numbers and numbers per epic. The postmortem and the pipeline review read from it.
- **Weekly numbers and the size count reach main through small PRs that merge themselves.** Why: the pipeline bot's bypass on main had to go. ([#3490](https://github.com/FriendlyInternet/nuxt-crouton/issues/3490))

## Waiting for GitHub's limit

- **Jobs wait when GitHub says "too many calls".** Then they try again. The longest wait is 20 minutes by default, 10 in many jobs, 2 in a few. If it would take longer, the call fails. A call that only reads is also tried again when GitHub answers with a server error (5xx): after 10, 30 and 60 seconds. A call that may have written something is never repeated, because it may have worked despite the error. ([#5543](https://github.com/FriendlyInternet/nuxt-crouton/issues/5543)) 25 workflows use it. Most of them also tell the status app how long they wait. Why: four kinds of jobs failed on 30 November. ([#4639](https://github.com/FriendlyInternet/nuxt-crouton/issues/4639), gh-wait.mjs)
- **Each of those jobs is meant to count its calls.** The hourly numbers add them up. Why: real numbers instead of estimates. ([#4776](https://github.com/FriendlyInternet/nuxt-crouton/issues/4776))

## Repo settings

- **Repo settings on 8 December 2026.** Public repo, merge commits and rebase allowed, squash off, auto-merge on, branches deleted after merge. Version 1 epic branches have their own rule (CI Gate plus Merge decision), which the pipeline bot may bypass. Four `trial-` rulesets are still on.
- **Settings kept in repo variables.** `MAX_WORKERS` (most builds at once; empty means no limit), `PIPELINE_V1` (`off` stops version 1), `PIPELINE_DEFAULT` (new epics on version 1), `SECRET_SCAN_ENFORCE` (secret scan may go red), `LABEL_READY_EPICS_APPLY` and `CLEANUP_BRANCHES_APPLY` (real run or dry run), `AGENT_HARNESS` (splitter on or off), `PIPELINE_OWNER` (whose `ok` counts, normally `pmcp`). The others set runners and email addresses.

## Exists, but nothing uses it

- **The old agent tree.** `task-orchestrator`, `task-decomposer` and `task-worker` are started by no workflow directly. Two ways in are left: a chat that types `/task-decompose`, and one Claude run after your reply that is told to continue with it. The splitter still has an old branch that can never run.
- **Checks no workflow starts.** lean-check, check-parked-tests (fails when run today), check-fetch-global, and the dead-target check for tickets, which only a skill names.
- **Scripts nothing starts.** Only their own tests or nothing at all name them: graduation-plan, spec-walklist, template-diagnostics, reply-replay-capture, migration-guard-corpus, qodo-score, requeue-bumped-preview, tag-production-deploy, traffic-waiting-backfill. Gallery-coverage is only named in a skill.
- **Files that rules name but do not exist.** `red-team-daily`, `a11y-daily`, `claude`, `decompose-on-issue` (removed in [#2892](https://github.com/FriendlyInternet/nuxt-crouton/issues/2892)) and `comment-dispatch`.
- **Old error text.** A failed run can still blame the "GLM Coding Plan", which the pipeline no longer uses.
