# Build review, merge, staging, closing

This part starts when a build is green and ends when its epic is closed. "Bot" means one of the pipeline's two accounts. A "work PR" is the PR for one ticket. An "epic PR" brings a whole epic branch into main.

## The build review looks at a green PR

A second AI compares the finished work PR with its ticket and approved plan. It can read, not write.

- **Only finished bot work PRs are reviewed.** The PR must be open, not a draft, and go into an epic branch or main. Epic PRs get no build review. Why: the review catches faults made during the build, which a plan review cannot see. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), [#3218](https://github.com/FriendlyInternet/nuxt-crouton/issues/3218), build-review-pick.mjs)
- **It starts when CI is green for that exact commit.** CI Gate is the one check that sums up CI. A review started by hand skips this test. Why: green CI alone was no longer enough; this review comes after it. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), build-review.yml)
- **Each commit is reviewed once.** A fix that only edits the PR description gets one extra review. Only our bots' notes say a review already ran. Why: such a fix was never looked at again. ([#3432](https://github.com/FriendlyInternet/nuxt-crouton/issues/3432), [#4987](https://github.com/FriendlyInternet/nuxt-crouton/issues/4987), build-review.yml)
- **A forgotten PR still gets its review.** If CI Gate has been green for 15 minutes and no review ran, the merge check starts one, once per commit. Only our bots' notes count as a review that ran. Why: PR [#3212](https://github.com/FriendlyInternet/nuxt-crouton/issues/3212) sat green with no review and no question to you. ([#3218](https://github.com/FriendlyInternet/nuxt-crouton/issues/3218), build-review-sweep.mjs)
- **No review means no approval.** If the model does not answer, or its verdict is unreadable, the PR gets a "failed" note. No other model steps in. Why (code comment): no silent switch to another model. (build-review.yml)
- **The reviewer must prove it cannot write.** If a test write succeeds, the review does not run. Why (code comment): no PR code may start with the reviewer. ([#3035](https://github.com/FriendlyInternet/nuxt-crouton/issues/3035), build-review.yml)
- **A waiting sign-off draft gets one "Ready for your ok" note per commit.** Only when CI Gate is green and the screenshot is posted. Why: nothing told you such a draft was ready. ([#4164](https://github.com/FriendlyInternet/nuxt-crouton/issues/4164), held-draft-ready.mjs)

## What the review judges

- **Seven points, each pass or fail.** The ticket's rule holds and a test aims at it. Code is moved, not copied. Quality gates are untouched. Nothing extra is built. The plan is followed. Every ticket step is done. Docs are updated. One fail means no-go. Why: two PRs had passed CI with copied code, a loosened gate, or another team's data reachable. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), build-reviewer.md)
- **A script can overrule the AI on two points.** It fails a copy whose original was left behind, an edited quality gate the ticket does not name, and a newly skipped test. Starter files of a new app are exempt. Why: a lenient model must not wave a bad PR through (code comment); starter files caused false alarms. ([#3160](https://github.com/FriendlyInternet/nuxt-crouton/issues/3160), [#4143](https://github.com/FriendlyInternet/nuxt-crouton/issues/4143), build-verdict.mjs)
- **Serious findings from an outside reviewer need an answer.** A go with an unanswered one becomes a no-go. Nobody asks for outside reviews any more. Why: bugs that reviewer had named still reached main. Asking stopped because the trial ended and you chose not to pay. ([#4318](https://github.com/FriendlyInternet/nuxt-crouton/issues/4318), [#4360](https://github.com/FriendlyInternet/nuxt-crouton/issues/4360), outside-review.mjs)

## What happens after the verdict

- **Go puts the label `build:approved` on the PR.** If your `ok` is still needed, the comment says "reply ok to merge". Why: PRs sat waiting because nothing said so. ([#4164](https://github.com/FriendlyInternet/nuxt-crouton/issues/4164), build-review.yml)
- **The first no-go goes back to the worker. The second one holds for you.** The ticket gets `status:blocked`. Every no-go since the newest go on that PR counts, also for old commits, but only from our bots. A go sets the count back to zero; a "needs your call" or a failed review leaves it as it is. Why: the ticket sets a limit of two rounds; no reason found for counting old commits; a build you had already approved landed on you after one new problem. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), [#4987](https://github.com/FriendlyInternet/nuxt-crouton/issues/4987), [#5001](https://github.com/FriendlyInternet/nuxt-crouton/issues/5001), build-review-rounds.mjs, build-review.yml, work-issue-pidev.yml)
- **"Needs your call" asks one yes/no question.** The ticket gets `status:blocked`. Why: for a product, data or cost choice. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), build-reviewer.md)
- **A PR that waits for you frees other tickets on the same package.** Why: one held PR kept another ticket parked for 3.5 hours. ([#3583](https://github.com/FriendlyInternet/nuxt-crouton/issues/3583), build-review.yml)

## When the merge check runs

One job decides whether a work PR may merge. It looks again whenever something could have changed.

- **It runs on every relevant event.** A new or updated PR, the `build:approved` label, CI or E2E (the browser tests) turning green, and your `ok`. Why: it used to ask once, ten seconds after the PR opened, and never again. ([#2013](https://github.com/FriendlyInternet/nuxt-crouton/issues/2013), [#3058](https://github.com/FriendlyInternet/nuxt-crouton/issues/3058), automerge-epic-subpr.yml)
- **It also runs every hour at :17.** The status app starts it. It rechecks only PRs where something changed, and all of them at least every six hours. Why: GitHub skipped most timed runs, and checking everything cost too many calls. ([#3361](https://github.com/FriendlyInternet/nuxt-crouton/issues/3361), [#4880](https://github.com/FriendlyInternet/nuxt-crouton/issues/4880), automerge-sweep.mjs)
- **It leaves drafts and PRs not made by a bot alone.** Why (code comment): a draft is waiting for sign-off. No reason found for skipping other people's PRs. (automerge-epic-subpr.yml)
- **Out of GitHub calls is not a failure.** The run stays green and the step is retried. It goes red only after 24 hours of waiting. Why: PRs got a red check and you got a ping with nothing wrong in the code. ([#3287](https://github.com/FriendlyInternet/nuxt-crouton/issues/3287), [#3306](https://github.com/FriendlyInternet/nuxt-crouton/issues/3306), handoff-sweep.yml)

## Checks that stop a work PR

- **Any finished red check stops it, also with your `ok`.** Cancelled and timed-out checks count as red, unless a newer run replaced them. Why: an `ok` once merged a PR with CI Gate and five other checks red. ([#4038](https://github.com/FriendlyInternet/nuxt-crouton/issues/4038), pr-merge-gate.mjs)
- **A missing CI Gate is not a pass.** The PR waits and gets one note. Why (code comment): CI once never started and a broken build reached main. ([#1698](https://github.com/FriendlyInternet/nuxt-crouton/issues/1698), automerge-epic-subpr.yml)
- **Other checks that are still running do not hold a merge.** Into an epic branch only CI Gate must be finished. A preview or screenshot that turns red later is too late. Into main, GitHub also waits for E2E Gate. Why (code comment): the merge check would wait on itself. ([#339](https://github.com/FriendlyInternet/nuxt-crouton/issues/339), pr-merge-gate.mjs) An epic PR into main is the exception: there every running check waits ([#5008](https://github.com/FriendlyInternet/nuxt-crouton/issues/5008)).
- **One kind of red is ignored after your `ok`.** A check that fails only because the PR adds the file that check loads. Not on v1 branches. Why: such PRs needed a merge by hand. ([#3470](https://github.com/FriendlyInternet/nuxt-crouton/issues/3470), first-run-check.mjs)
- **A conflict with main starts a worker that merges main in.** This works for bot-made epic PRs and work PRs into main, once per commit. Why: GitHub runs no checks on a conflicting PR, so it sat forever. ([#2875](https://github.com/FriendlyInternet/nuxt-crouton/issues/2875), [#4260](https://github.com/FriendlyInternet/nuxt-crouton/issues/4260), epic-conflict-resolver.mjs)
- **A conflict with an epic branch starts nothing.** The PR waits, without a note. Why: no reason found. (pr-merge-gate.mjs)

## Who must say yes

- **Into an epic branch: the build review.** The go must be for the newest commit. Your `ok` alone is not enough, unless the review held the PR for you and your `ok` came after that. Why: the review replaced the human step there; a PR had also merged before its last commit was reviewed. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), [#3467](https://github.com/FriendlyInternet/nuxt-crouton/issues/3467), [#3173](https://github.com/FriendlyInternet/nuxt-crouton/issues/3173), pr-merge-gate.mjs)
- **Shared code in `packages/` follows that same rule.** No `ok` from you is needed. Why: your decision of 27 Oct; your step moved to the epic PR. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), shared-code-hold.mjs)
- **Workflow files merge into the epic branch on the build review's go, like `packages/`.** Without `build:approved` they wait. The epic PR into `main` lists the changed workflow files at the top, so you see them before your `ok`; the list is read once when that PR opens. Why: your decision of 8 Dec replaced the 27 Oct one — the second `ok` on each ticket PR cost about 10 extra replies. ([#5000](https://github.com/FriendlyInternet/nuxt-crouton/issues/5000), [#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), shared-code-hold.mjs, epic-ready.mjs)
- **A work PR into main: your `ok`.** It merges whatever the build review said, also no-go, failed or not run yet. Why: you had to say `ok` and then still tap Merge. ([#3103](https://github.com/FriendlyInternet/nuxt-crouton/issues/3103), pr-merge-gate.mjs)
- **A work PR into main that only touches `pocs/` needs no `ok`.** A review go on the newest commit is enough. Why: most of your `ok`s went to code that is safe to fail. ([#3757](https://github.com/FriendlyInternet/nuxt-crouton/issues/3757), pr-merge-gate.mjs)
- **The merge keeps all commits.** If two merges collide, it tries up to three times. Why: the second of two quick `ok`s failed and waited for the hourly run. The merge check does not tie the merge to the commit it judged. ([#2904](https://github.com/FriendlyInternet/nuxt-crouton/issues/2904), automerge-epic-subpr.yml)

## When your ok counts

- **Only your own account can merge with `ok`.** Comments that open with the robot header do not count. Why (code comment): agents post from your account. ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), owner-merge-go.mjs)
- **`ok` must be the whole reply.** Punctuation or an emoji after it is fine. `ok, but change X` is a change request. Why (code comment): a casual "ok, change X first" must never merge. ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), approval.mjs)
- **The older words are looser.** `lgtm, but rename X` counts as yes. So does a longer comment with one line of only check marks. Why: no reason found for the looseness; the words are kept because old texts use them (code comment). (approval.mjs)
- **Your newest comment wins.** After an `ok`, even "thanks" cancels it. So does a chat's comment from your account without the robot header on its first line. Why (code comment): any later reply that is not a yes is a change request. No reason found for the chat case. ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), owner-merge-go.mjs)
- **A new worker commit cancels your `ok`.** If the PR needs it, one note asks for `ok` again. Why: a revision made after your `ok` could have merged unapproved. ([#3105](https://github.com/FriendlyInternet/nuxt-crouton/issues/3105), [#4815](https://github.com/FriendlyInternet/nuxt-crouton/issues/4815), owner-merge-go.mjs)
- **The commit's own date is compared, not the push time.** A commit made before your `ok` but pushed after it does not cancel it. Why: no reason found. (owner-merge-go.mjs)
- **A CI fix by the bot keeps your `ok`.** Why: a red check after your `ok` should start a fix, not ask you again. ([#3058](https://github.com/FriendlyInternet/nuxt-crouton/issues/3058), [#3105](https://github.com/FriendlyInternet/nuxt-crouton/issues/3105), ci-fix-commit.mjs)
- **A merge commit keeps your `ok` too.** A work PR into main then waits for a review of the new commit. An epic PR does not. Why: a solved conflict is code you never saw. No reason found for leaving epic PRs out. ([#3467](https://github.com/FriendlyInternet/nuxt-crouton/issues/3467), pr-merge-gate.mjs)
- **An `ok` that cannot count yet gets one note saying why.** This is for work PRs into an epic branch. Why: an `ok` on a twice-rejected build was silently ignored. ([#3173](https://github.com/FriendlyInternet/nuxt-crouton/issues/3173), ok-reply.mjs)

## Two other ways an ok acts

- **`ok` on a draft PR makes it ready.** Any collaborator can do this. Into an epic branch the build review comes next. Into main, your same `ok` also counts as the merge yes, so it can merge without a review. Why: a held draft had no way out. ([#2051](https://github.com/FriendlyInternet/nuxt-crouton/issues/2051), on-comment.yml)
- **`ok` on a blocked ticket merges its linked PR into the epic branch.** Only yours counts, and only for a PR whose branch is in this repo. CI Gate must be green and nothing red. No build review is needed, drafts included, and workflow files are not held. If a check stops it, the ticket stays blocked and you must say `ok` again. A reply on a held plan never merges. Why: approved PRs stalled (code comment); the check test came after a red merge. ([#1663](https://github.com/FriendlyInternet/nuxt-crouton/issues/1663), [#4038](https://github.com/FriendlyInternet/nuxt-crouton/issues/4038), pr-merge-gate-io.mjs)

## Version 1 epic branches

An optional way of merging for one epic. The label `pipeline:v1`, or a repo setting, picks it when the branch is made.

- **GitHub does the waiting.** On by default for such branches; the repo setting `PIPELINE_V1=off` stops it. Our job only writes a check called Merge decision. GitHub merges when that check and CI Gate are green. Who must say yes stays the same. Why: most merge bugs sat in deciding when to look again. ([#3458](https://github.com/FriendlyInternet/nuxt-crouton/issues/3458), [#3501](https://github.com/FriendlyInternet/nuxt-crouton/issues/3501), v1-merge-io.mjs)
- **The pipeline app may pass these branch rules.** It merges by itself only when GitHub refuses auto-merge because the PR is already clean, and then it checks CI first. Why: the app must push straight to epic branches. ([#3501](https://github.com/FriendlyInternet/nuxt-crouton/issues/3501), v1-merge-io.mjs)

## The epic PR opens by itself

- **It opens when every ticket of the epic is closed.** Closed as "not planned" also counts. The branch must differ from main, and no epic PR may be open already. A ticket that is its own epic works the same way. Why: single-ticket epics never got their PR; empty PRs were opened (code comment). ([#2152](https://github.com/FriendlyInternet/nuxt-crouton/issues/2152), epic-ready.mjs)
- **It waits while listed steps have no ticket.** New since 8 Dec: a numbered list under a "Steps" heading in the epic's text counts too. The epic needs at least as many tickets as steps. A struck-through step does not count. Why: epic [#4910](https://github.com/FriendlyInternet/nuxt-crouton/issues/4910) closed itself after step 1 of 4. ([#4936](https://github.com/FriendlyInternet/nuxt-crouton/issues/4936), epic-steps.mjs)
- **On a step-by-step epic, one note names the next step that needs a ticket.** Why: such epics just sat there. ([#4163](https://github.com/FriendlyInternet/nuxt-crouton/issues/4163), epic-ready-pr.mjs)
- **Your earlier approvals of shared code are carried over.** Only if you approved every work PR that touched `packages/`. `Packages-approved:` lines in the tickets are copied as well. Otherwise the PR lists what is not signed off. Why: an epic PR failed that check although you had approved every part. ([#2494](https://github.com/FriendlyInternet/nuxt-crouton/issues/2494), [#3659](https://github.com/FriendlyInternet/nuxt-crouton/issues/3659), epic-ready.mjs)
- **It asks you for a review and names dropped steps.** Why: epics were signed off while part was never built. ([#4316](https://github.com/FriendlyInternet/nuxt-crouton/issues/4316), epic-ready.mjs)

## The epic PR merges into main

- **It needs your `ok` and every check green** (grey or skipped is fine). A check that was also red on main does not count; the "✅ Merged" note lists those ([#4946](https://github.com/FriendlyInternet/nuxt-crouton/issues/4946)). A red deploy or packages check now holds it. Why: your `ok` should be the only human step, and a red check outside the two gates used to merge anyway. ([#2819](https://github.com/FriendlyInternet/nuxt-crouton/issues/2819), [#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), [#5008](https://github.com/FriendlyInternet/nuxt-crouton/issues/5008), epic-merge-decision.mjs)
- **If CI Gate or E2E Gate is red after your `ok`, the fix bot starts.** It reads failed CI and E2E runs, not deploys; when only another check is red you get a note naming it, to fix or re-run ([#5008](https://github.com/FriendlyInternet/nuxt-crouton/issues/5008)). The PR merges once green while your `ok` stands. Why: you were asked to approve again and nothing was started. ([#3105](https://github.com/FriendlyInternet/nuxt-crouton/issues/3105), on-comment.yml)
- **If checks are still running, it merges later by itself.** GitHub's own auto-merge is not used. Why: that would merge without looking at your `ok`. ([#3105](https://github.com/FriendlyInternet/nuxt-crouton/issues/3105), on-comment.yml)
- **If it conflicts with main, your `ok` starts the conflict worker.** If the last try was refused or got stuck, the reply says so. Why: an `ok` waited forever for checks that could not run. ([#3227](https://github.com/FriendlyInternet/nuxt-crouton/issues/3227), [#4825](https://github.com/FriendlyInternet/nuxt-crouton/issues/4825), epic-conflict-resolver.mjs)

## GitHub's own rules

- **Main accepts changes only through a PR with CI Gate and E2E Gate green.** Nobody can skip this, also not the pipeline app. Force-push and deletion are blocked. No GitHub approval is needed. Why: a hand merge could land red browser tests. ([#2334](https://github.com/FriendlyInternet/nuxt-crouton/issues/2334), live rules read 8 Dec)
- **Normal epic branches have no GitHub rules.** Only our scripts guard them. Why: no reason found. (live rules)
- **Four trial rule sets are still on.** Their ticket said to remove the trial rules afterwards. Each covers only a trial branch. ([#3459](https://github.com/FriendlyInternet/nuxt-crouton/issues/3459), live rules)

## After a merge

- **The ticket named after `Closes` is closed.** GitHub does this itself only for main, so a script does it for epic branches. An example inside code does not count. Why (code comment): a quoted example once closed a real ticket. (wave-release.mjs)
- **A blocked ticket stays open after a merge into an epic branch.** Unless the PR has `build:approved`, you merged it by hand, or your `ok` stands. Why (code comment): a human step is still pending. The three exceptions came from epics that stalled. ([#3039](https://github.com/FriendlyInternet/nuxt-crouton/issues/3039), [#3202](https://github.com/FriendlyInternet/nuxt-crouton/issues/3202), [#3368](https://github.com/FriendlyInternet/nuxt-crouton/issues/3368), wave-release.mjs)
- **Into main, GitHub closes the ticket even when it is blocked.** The PR only gets a warning. Why: a ticket was closed while your reply was pending. ([#1253](https://github.com/FriendlyInternet/nuxt-crouton/issues/1253), warn-closes-blocked.yml)
- **Closing a ticket removes its status labels and starts what waited on it.** A ticket starts when all its `Blocked-by:` tickets are closed, unless its epic branch is red. A `status:blocked` label on it does not stop this. Why: no reason found for that last part. (wave-gate.mjs)
- **A work PR closed without merging unblocks its ticket.** Why (code comment): the held PR was replaced or dropped. (on-pr-close.yml)
- **The epic branch stays while the epic is open.** After that it is deleted only if main has all of it. Why: later fixes had no branch to land on. ([#2788](https://github.com/FriendlyInternet/nuxt-crouton/issues/2788), epic-branch-keep.mjs)
- **Clean-up happens by itself.** Closing a PR deletes the previews of all closed PRs. Deleting an app's folder from main removes its staging app and storage, and its database after a backup. Production of a launched app is never touched. The job goes red if something is left. Why: no reason found beyond not doing it by hand. ([#2865](https://github.com/FriendlyInternet/nuxt-crouton/issues/2865), on-pr-close.yml, teardown-on-removal.yml)

## Staging

- **A merge to main deploys each app it touches.** That means its own folder, the lockfile or a package it uses. POCs work the same way. If the list of changes cannot be read, the run goes red. Why (code comment): a deploy was once silently skipped. (deploy-detect.mjs)
- **Every PR that touches an app gets its own preview.** A newer push to the PR cancels an older preview. A deploy to main is never cancelled halfway. Why: previews used to overwrite shared staging; stopping a database change halfway is dangerous. ([#2020](https://github.com/FriendlyInternet/nuxt-crouton/issues/2020), [#1523](https://github.com/FriendlyInternet/nuxt-crouton/issues/1523), deploy-apps.yml)
- **After a deploy, a script signs in and tests the app.** On main a failure makes the run red. On a PR it is only a comment, except for velo and kassa. Why: a failing test on main used to disappear as a warning. ([#1106](https://github.com/FriendlyInternet/nuxt-crouton/issues/1106), [#2812](https://github.com/FriendlyInternet/nuxt-crouton/issues/2812), deploy-app.yml)

## The alarm after a merge

- **A failed deploy on main opens one ticket and pings you.** There is one for all apps, one for all POCs and one for the docs. New failures are added as comments. Known network hiccups do not ping. Why: three separate tickets were opened for two hiccups and one solved fault. ([#1639](https://github.com/FriendlyInternet/nuxt-crouton/issues/1639), deploy-failure-report.mjs)
- **You close deploy tickets yourself.** One that nobody touched for 30 days is no longer found, so a new one opens. Why: even a solved hiccup deserves a trace; no reason found for the 30 days. ([#1639](https://github.com/FriendlyInternet/nuxt-crouton/issues/1639), report-failed-deploy.yml)
- **Red CI or E2E on main opens a "main is red" ticket.** It closes itself when every job that failed has passed again. Why: nothing reacted to a red main. ([#4784](https://github.com/FriendlyInternet/nuxt-crouton/issues/4784), report-failed-deploy.yml)
- **Nothing else raises this alarm.** Other deploys, such as themes, are not watched. Cancelled and timed-out runs do not count. Why: no reason found. (report-failed-deploy.yml)

## The test card

- **You get one card when the epic is on staging.** All its tickets must be closed and the work must be in a successful Deploy Apps run. You also get one email with a sign-in link. Why: one short card to test from your phone. ([#2541](https://github.com/FriendlyInternet/nuxt-crouton/issues/2541), post-test-card.mjs)
- **"On main" means a merged epic PR, or every ticket's own PR merged into main.** Tickets without a PR are ignored, but at least one must have one. One merged epic PR is enough, even if a second is still open. Why: epics without an epic PR never got a card; no reason found for the second-PR case. ([#4912](https://github.com/FriendlyInternet/nuxt-crouton/issues/4912), epic-on-main.mjs)
- **The card does not wait for steps without a ticket.** Why: no reason found. (test-card.mjs)
- **POC deploys never start a card.** An epic with only POC work gets one only if it is still open at the next Deploy Apps run. Only the first 100 open epics are looked at. Why: no reason found. (post-test-card.yml)
- **`ok` marks the epic verified and starts the postmortem.** Any collaborator may answer. A line that starts with `ok` is enough, so `ok but the button is broken` passes. A chat's comment with the robot header passes too. Why: no reason found for these loose rules. ([#2542](https://github.com/FriendlyInternet/nuxt-crouton/issues/2542), approval.mjs, handle-test-reply.mjs)
- **`not ok: ...` marks it failed and makes a fix ticket.** Nothing starts that ticket. Once it is closed and its fix is on staging, you get a fresh card. Why: your note becomes a task, and failed epics could never finish. No reason found for not starting it. ([#2542](https://github.com/FriendlyInternet/nuxt-crouton/issues/2542), [#4039](https://github.com/FriendlyInternet/nuxt-crouton/issues/4039), handle-test-reply.mjs)
- **If the app breaks while a card is open, the epic gets a "don't test yet" note.** And one when it is back. Why: you were sent to test an app that could not save. ([#2870](https://github.com/FriendlyInternet/nuxt-crouton/issues/2870), notify-app-state.mjs)
- **The note after your `ok` can wrongly say "not on main yet".** It still uses the old way of looking. The real closing decision does not. Why: no reason found. (handle-test-reply.mjs)

## The quiz

- **After app or package work reaches main, you get 3 to 5 questions.** They ask how the product now behaves. Only your answers count. It blocks nothing. Why: green code does not prove it does what you think (code comment). ([#3715](https://github.com/FriendlyInternet/nuxt-crouton/issues/3715), owner-quiz.mjs)

## The postmortem and closing the epic

- **The pipeline writes the postmortem when the last ticket closes.** The epic PR merging, or your test-card `ok`, can also start it. It waits for steps without a ticket, but a start by your `ok` or by hand does not. Why: nothing in the flow wrote them any more. ([#3425](https://github.com/FriendlyInternet/nuxt-crouton/issues/3425), postmortem.mjs)
- **If writing fails, a "skipped" note is posted.** The epic then stays open until a retry by hand, your test-card `ok`, or `/close-epic`. Why: no reason found for waiting; the ticket said closing goes on. ([#3425](https://github.com/FriendlyInternet/nuxt-crouton/issues/3425), epic-auto-close.mjs)
- **The epic closes by itself when five things are true.** All tickets closed, no step without a ticket, work on main, test card ok, postmortem posted. Why: your decision of 12 Nov on main, card and postmortem; the step rule is from 8 Dec. ([#3012](https://github.com/FriendlyInternet/nuxt-crouton/issues/3012), [#4936](https://github.com/FriendlyInternet/nuxt-crouton/issues/4936), epic-auto-close.mjs)
- **No card is awaited when the work touched no app or package.** Pipeline-only epics close without your test. So do epics that only touch `pocs/`, unless a card was already posted. Why: pipeline-only epics have no card; no reason found for POCs. ([#3012](https://github.com/FriendlyInternet/nuxt-crouton/issues/3012), epic-auto-close.mjs)
- **`/close-epic` is the way around.** It needs write access. With the label `status:ready-to-close` it closes at once. It then ignores main, the test card and open tickets. Without that label, all tickets must be closed. If there is no postmortem yet, it starts one and closes after it, even if that one fails. Steps listed only in the epic's text do not stop it. Why: the fallback for dropped or optional steps. ([#856](https://github.com/FriendlyInternet/nuxt-crouton/issues/856), [#4936](https://github.com/FriendlyInternet/nuxt-crouton/issues/4936), close-epic.mjs)
- **Once a day a job can put "ready to close" or "needs postmortem" on finished epics.** It only writes when a repo setting is on. Why: finished epics sat open unseen. ([#763](https://github.com/FriendlyInternet/nuxt-crouton/issues/763), label-ready-epics.mjs)

## Production

- **Production only starts by hand.** A merge or a PR can never do it. Why (code comment): standing rule [#318](https://github.com/FriendlyInternet/nuxt-crouton/issues/318). Only told: agents do this only when you ask for it. (deploy-apps.yml)
- **It first waits for staging of the same commit.** It refuses if that failed or was cancelled. It goes on if that merge did not deploy this app, or has no staging run. Why: a production start used to kill the staging deploy it depended on. ([#1699](https://github.com/FriendlyInternet/nuxt-crouton/issues/1699), await-staging.mjs)
- **Then it tests the live staging app and stops if that is red.** The option `skip_staging_smoke` skips both the wait and this test, with a loud warning. Why: nothing broken on staging may reach production; the option is for an urgent fix while staging is down. ([#1107](https://github.com/FriendlyInternet/nuxt-crouton/issues/1107), deploy-app.yml)
- **An app that sends email needs its email key.** The deploy stops without it. It is checked again after the deploy. Why: production could ship without a key. ([#3437](https://github.com/FriendlyInternet/nuxt-crouton/issues/3437), email-key-check.mjs)
