# Plan and plan review

"Tried" means the real function was run with test input. A "round" is one plan review. A "hold" means the ticket gets the label `status:blocked` and waits for you.

## Plan first, or build straight away

A started ticket (label `work-this`) that is not an epic and needs no mockup first is sorted by a script. It looks at the labels and at the words in the ticket. No AI is involved.

- **These labels mean plan first: `plan-first`, `type:fix`, `workflow`.** Why: one bug fix (PR #2701) took two unchecked guesses before anyone ran the test. `workflow` was added after you had to stop #3251 by hand, because it skipped the plan. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), [#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), [#3256](https://github.com/FriendlyInternet/nuxt-crouton/issues/3256), plan-route.mjs)
- **A ticket that names a folder in `packages/` gets a plan.** The words count, not the label: a `pkg:` label alone does nothing (tried). Why: package changes should be right the first time. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), [#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-routing.json)
- **A ticket that names something under `.github/workflows/`, `scripts/` or `.claude/` gets a plan.** A folder such as `.claude/agents` is enough. A bare `scripts/` is not (tried). Why: the 29 Oct audit found most real bugs in the pipeline's own files. ([#3256](https://github.com/FriendlyInternet/nuxt-crouton/issues/3256), plan-routing.json)
- **Some sensitive text also means plan.** It looks for "pairing", "multi-team", "scoped access", a filter by team, or a `server/` path with "sync" in it. The plain words "auth" and "sync" do nothing (tried). Why: login, sync and team data were named as risky. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-routing.json)
- **Everything else is built directly.** Why: small chores and app-only tweaks keep the fast path. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-route.mjs)
- **`no-plan` skips the plan and beats all of the above, also `plan-first`.** Why: you wanted a manual skip. Why it beats `plan-first`: no reason found. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-route.mjs)
- **A ticket that asks for a mockup first goes to the mockup step before any plan.** Why: #3207 named a package, went to planning, never got its mockup and was rejected twice. ([#3238](https://github.com/FriendlyInternet/nuxt-crouton/issues/3238), label-router.yml)
- **A ticket that already has `plan:approved` goes straight to the build.** Why: a ticket that waited its turn must not be planned again. To build from a changed ticket text, take the label off first. ([#3214](https://github.com/FriendlyInternet/nuxt-crouton/issues/3214), label-router.yml)

## Writing the plan

An AI planner looks into the ticket and posts one plan as a comment. It should change no code and open no PR.

- **The planner does not start when the ticket is already taken.** That means: the ticket is closed, someone else's PR for it is open or already merged to main, or it was marked in progress less than 90 minutes ago. A merge from before the ticket was last reopened does not count. The pipeline's own open PR does not stop a plan. Why: on 5 Aug three tickets were built twice. ([#1890](https://github.com/FriendlyInternet/nuxt-crouton/issues/1890), pipeline-loop-guard.mjs)
- **A plan does not wait for other work on the same package.** Why: a plan changes no code, so it cannot collide. #3207 got no plan because an unrelated fix was in review. ([#3214](https://github.com/FriendlyInternet/nuxt-crouton/issues/3214), traffic-control.mjs)
- **A first plan does wait when too many runs are going.** The limit is the setting `MAX_WORKERS`. The label `urgent` skips the wait. Why: on 19 Nov a burst of tickets used up the hourly GitHub allowance. ([#3403](https://github.com/FriendlyInternet/nuxt-crouton/issues/3403), traffic-control.mjs)
- **A re-plan never waits.** Why (code comment): it finishes work that is already under way. (work-issue-pidev.yml)
- **The planner runs on the strong model, Opus.** Why: plans took about 4 rounds when a smaller model wrote them and the strongest one judged them. ([#3343](https://github.com/FriendlyInternet/nuxt-crouton/issues/3343), pipeline-models.json)
- **A plan run is cut off at 45 minutes, setup included.** The planner step has its own 45-minute limit, but the job limit ends first. Why: no reason found. (work-issue-pidev.yml)
- **The planner must see the problem happen before it writes.** It runs the app or the failing test. For a staging bug it signs in to staging with the test login. Only told; the review judges it. Why: plans were guesses, and workers could not sign in to staging. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), [#2760](https://github.com/FriendlyInternet/nuxt-crouton/issues/2760), pi-planner.md)
- **For a bug, it must find when the bug came in.** Only told. Why: no reason found beyond the repo's general bug rule. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), pi-planner.md)
- **It must not commit, open a PR, or block the ticket unless it needs you.** Only told. Why: the first run only investigates. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), pi-planner.md)
- **No plan posted means a red run.** Why: posting the plan is the whole job. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), work-issue-pidev.yml)

## What a plan must look like

A script checks the form. The planner is told to run it before posting. The workflow runs it after posting, and the review runs it again.

- **Eight parts must be filled in.** Reproduced, Cause, Fix, Files, Test, Docs, Assumptions, Needs owner. Why: you asked for a first plan that is "very thoroughly prepared"; Docs came later because planners only looked at docs when forced. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), [#3568](https://github.com/FriendlyInternet/nuxt-crouton/issues/3568), plan-shape.mjs)
- **The test part is a checklist.** Each line has a command, or says why a person must look. Why: so the pipeline can run those commands later. ([#3194](https://github.com/FriendlyInternet/nuxt-crouton/issues/3194), plan-checklist.mjs)
- **The form check refuses a test line that does not say what fails on main, or says it already passes.** A Run line must say "Fails on main: <reason>"; a reason starting with n/a, none, a dash, "a guard" or "already passes" is refused, and such a check goes on the "Still green:" line in Fix. A refused line is still run by Plan checks. The note saying which line a test proves is still only told. Why: #5378 went red because an approved plan listed the full package type check as a test line. ([#5392](https://github.com/FriendlyInternet/nuxt-crouton/issues/5392), pi-planner.md, plan-checklist.mjs)
- **Every assumption needs a reason, evidence, and "verified" or "unverified".** "Verified" needs a link, a commit, or a file with a line number. Why: you asked for reasons with links. Honest assumptions were later rejected over formatting, so the form was loosened. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), [#3271](https://github.com/FriendlyInternet/nuxt-crouton/issues/3271), plan-shape.mjs)
- **The docs part lists each doc sentence the change touches.** For each: is it true today, does this change break it, and what will be edited. "None" needs a reason. A sentence marked "checked" needs a link to the exact line. Why: without a fixed part nobody looked. ([#3568](https://github.com/FriendlyInternet/nuxt-crouton/issues/3568), plan-shape.mjs)
- **Needs owner counts only your `ok` on this plan, or a line in the Decisions list.** An `ok` on an earlier plan or an earlier ticket text is not cited. A plan never says the plan review collects your `ok`: on a go the build starts at once, and your gate is the `ok` on the PR. The form check rejects the two phrasings it can see ("approved the plan" and "the review collects the owner's ok"); the rest is only told. Why: on #2599 (9 Dec) a re-plan leaned on an `ok` from 20 Nov and said the review would still ask you. ([#5087](https://github.com/FriendlyInternet/nuxt-crouton/issues/5087), pi-planner.md, plan-shape.mjs)
- **A change on screen must name the page to look at.** Only told, under the Fix part. If it is missing, the form check still passes. Why: no reason found. (pi-planner.md)
- **A plan too big for one run may move part of the ticket to a new ticket.** It names what moves, which tests move, and why. Why: #4096 was stopped at the time limit twice. ([#4184](https://github.com/FriendlyInternet/nuxt-crouton/issues/4184), plan-shape.mjs)
- **A plan with the wrong form turns the run red and gets a note: "the build will not use it".** It is still reviewed, and a wrong form always fails there. That costs one round and the planner runs again. Why for the note: before, you got a vague "produced nothing" alarm. ([#3028](https://github.com/FriendlyInternet/nuxt-crouton/issues/3028), work-issue-pidev.yml, plan-verdict.mjs)

## The plan review: ten checks

A second AI reads the ticket text, the plan and the code on main, and grades ten points. It must write its verdict in a fixed form.

- **Only a plan posted by the pipeline's own bot starts a review.** Why (code comment): a person must not start an expensive run by pasting the hidden plan marker. (on-comment.yml)
- **The plan marker must be the very first line, or no review starts.** Why: a review that quoted the marker was once taken for a new plan. The form check is looser: it accepts other hidden lines above it, so such a plan passes the form and is never reviewed. ([#3359](https://github.com/FriendlyInternet/nuxt-crouton/issues/3359), on-comment.yml)
- **The reviewer runs on the strongest model and there is no backup model.** If the model does not answer, you get a note and nothing is approved. Why: never switch models silently. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), pipeline-models.json)
- **The reviewer can read GitHub but not write.** A test write must fail first, or the review does not run. It is told to look further than the plan's own links. Why: it had approved 0 of 16, partly because it could not check things itself. ([#3035](https://github.com/FriendlyInternet/nuxt-crouton/issues/3035), on-comment.yml)
- **Check 1: the problem was really seen, not reasoned.** For pipeline changes, reading the real run logs counts. Why: the two guesses in PR #2701. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), [#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-reviewer.md)
- **Check 1b: every assumption has a reason, and its evidence says what the plan claims.** Why: your request of 27 Oct. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), [#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-reviewer.md)
- **Check 2: the cause is proven.** A "should" or "probably" fails. Why: unchecked guesses. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-reviewer.md)
- **Check 3: no hidden assumptions.** An honest "unverified" with a reason passes. A wrong or missing docs line fails. Why: honest plans were being rejected for being honest; your decision of 29 Oct. ([#3035](https://github.com/FriendlyInternet/nuxt-crouton/issues/3035), [#3568](https://github.com/FriendlyInternet/nuxt-crouton/issues/3568), plan-reviewer.md) A test line whose check already passes on main fails too, even when the ticket names that suite. ([#5392](https://github.com/FriendlyInternet/nuxt-crouton/issues/5392))
- **Checks 4 and 5: the smallest change, and no hacks.** Why: you wanted over-engineering checked. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), [#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-reviewer.md)
- **Check 6: it does what the ticket asks, nothing extra, and fits one run.** Why for the size part: #4096. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), [#4184](https://github.com/FriendlyInternet/nuxt-crouton/issues/4184), plan-reviewer.md)
- **Check 7: nothing needs your decision.** Product, data, cost, or a step that cannot be undone. An open design approval also fails here. The reviewer may not ask you to approve a mockup, because it cannot see the thread. Why: those calls are yours. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), [#3238](https://github.com/FriendlyInternet/nuxt-crouton/issues/3238), [#4524](https://github.com/FriendlyInternet/nuxt-crouton/issues/4524), plan-reviewer.md)
- **Check 8: the plan names the rule that must stay true and tests that rule.** Why: the ticket for #2725 described a mechanism but not the rule. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), plan-reviewer.md)
- **Check 9: nothing goes against what was already decided or found.** Why: an instruction in #227 went against a recorded experiment. ([#2754](https://github.com/FriendlyInternet/nuxt-crouton/issues/2754), plan-reviewer.md)
- **The ticket's Decisions list beats the rest of the ticket.** Only told. Why: a reviewer twice called your own rule "out of scope", and the worker removed it. ([#3054](https://github.com/FriendlyInternet/nuxt-crouton/issues/3054), plan-reviewer.md)

## How the verdict is made

A script adds up the checks. It can turn a pass into a fail, never a fail into a pass.

- **The ten checks decide, not the reviewer's own word.** All passed is a go. Only check 7 failed is a question for you. Anything else is a no-go. If the reviewer writes "no-go" but passes all ten, the plan is approved (tried). Why: no reason found for that last case. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-verdict.mjs)
- **A "go" from the reviewer with a failed check approves nothing.** The run goes red and you are told to re-run the review. The same happens with no verdict or an unreadable one. If the script itself also failed a check, it is simply a no-go. Why (code comment): such a go is rejected, not trusted. (plan-verdict.mjs, on-comment.yml)
- **"Reproduced: no" always fails check 1, even with a good reason.** The review can never approve such a plan. You still can, after two rejections. Why: it must be seen, not reasoned. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-verdict.mjs)
- **One doubtful word in the Cause part fails check 2.** The words: should, probably, likely, presumably, might, I think, seems to. "It should return the id" fails too (tried). Why: a claim without a check. Only three of the words are in the ticket; for the rest no reason found. The planner is not told about this. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), plan-verdict.mjs)
- **A mockup that was asked for but never posted always becomes a question for you.** Also when other checks failed, or all passed (tried). Why: on #4520 you were asked to approve a mockup nobody had made. ([#4524](https://github.com/FriendlyInternet/nuxt-crouton/issues/4524), plan-verdict.mjs)
- **A plan that says it waits for a "design sign-off" is also a question for you.** This beats failed checks too (tried). Why: your decision of 7 Nov, as recorded on the ticket: a pending design approval is a hold, not a rejection. ([#3238](https://github.com/FriendlyInternet/nuxt-crouton/issues/3238), plan-verdict.mjs)
- **A plan that says "Needs owner: yes" can still be approved without you.** If the reviewer passes check 7, the plan goes ahead (tried). Why: no reason found. (plan-verdict.mjs)
- **The label `plan:unverified` goes on when the plan says "Reproduced: no".** Nothing reads it. Why: the first ticket asked for the label. ([#2755](https://github.com/FriendlyInternet/nuxt-crouton/issues/2755), work-issue-pidev.yml)

## After a no-go: try again or hold

- **At most 3 rounds.** Round 1: the planner tries again. Round 2: it tries again, unless check 7 or 9 failed; then it holds for you. Round 3: hold. Why: on 3 Nov all 4 new plans were held after round 2, mostly for small things the planner could fix itself. ([#3279](https://github.com/FriendlyInternet/nuxt-crouton/issues/3279), plan-verdict.mjs)
- **The round count never starts over.** It counts every bot no-go the ticket ever had. After a hold at round 3, a new plan gets one try. Why: no reason found. (on-comment.yml)
- **The rejection comment does not tell you that you can overrule it.** It only asks for guidance. Why: no reason found. (plan-verdict.mjs)

## Writing the plan again

The planner gets the review, or your reply, and improves the plan.

- **It starts from the best earlier plan, not the last one.** Best means most checks passed. Why: you asked for this on 4 Nov. ([#3341](https://github.com/FriendlyInternet/nuxt-crouton/issues/3341), best-plan.jq)
- **It keeps what passed and lists what changed.** The list is checked for being there, not for being true. Why: 42% of later failures were points that had passed before. ([#3341](https://github.com/FriendlyInternet/nuxt-crouton/issues/3341), pi-run.mjs, plan-shape.mjs)
- **It must re-read the ticket and tick off each item.** Why: on 29 Oct, 7 of 9 second rejections were mostly for things the ticket already said. ([#3149](https://github.com/FriendlyInternet/nuxt-crouton/issues/3149), plan-shape.mjs)
- **The review's script does not check those two extra parts.** The run after posting does: it goes red and says "the build will not use it". The review can still approve the plan, and then it is built. Why: no reason found. (plan-verdict.mjs, work-issue-pidev.yml)
- **"Start fresh" throws the old plan away.** It works in your reply or in the Decisions list. Once it is in that list, every later re-plan starts fresh. Why: for when you change direction. ([#3341](https://github.com/FriendlyInternet/nuxt-crouton/issues/3341), pi-run.mjs)
- **A fresh plan goes red if it follows its instructions.** The planner is told it may skip the "what changed" part. The check after posting still wants it (tried). Why: no reason found. (work-issue-pidev.yml)

## Your reply on a held plan

Only your GitHub login counts. After you reply, the question gets one line that says how your answer was read ([#4207](https://github.com/FriendlyInternet/nuxt-crouton/issues/4207)).

- **Anyone else's reply does nothing.** Why: before, a reply from anyone could restart a plan. ([#4168](https://github.com/FriendlyInternet/nuxt-crouton/issues/4168), comment-route.mjs)
- **On a question, any reply from you starts a new plan.** It does not start the build. Why: #3082 sat 3.5 hours after your answer. ([#3564](https://github.com/FriendlyInternet/nuxt-crouton/issues/3564), plan-hold.mjs)
- **A bare `ok` on a question is saved in the Decisions list as "yes".** The planner is told not to ask again. That counts only for a Decisions line written after the previous plan; an older `ok` is not an answer ([#5087](https://github.com/FriendlyInternet/nuxt-crouton/issues/5087)). `ok: some text` is not read as yes: it is a comment to plan from. Why: your `ok` on #4036 was dropped. ([#4082](https://github.com/FriendlyInternet/nuxt-crouton/issues/4082), plan-hold.mjs)
- **On a plan rejected at least twice, `ok: <reason>` builds it anyway.** Your reason is saved on the ticket and its epic, and the worker is told it counts. Why: your decision of 29 Oct. ([#3024](https://github.com/FriendlyInternet/nuxt-crouton/issues/3024), [#3272](https://github.com/FriendlyInternet/nuxt-crouton/issues/3272), plan-held.mjs)
- **On such a plan a bare `ok` only gets the question "why?".** So does "approved, but change x" (tried). Any other text starts a new plan. Why: same decision of 29 Oct. ([#3024](https://github.com/FriendlyInternet/nuxt-crouton/issues/3024), [#3272](https://github.com/FriendlyInternet/nuxt-crouton/issues/3272), plan-held.mjs)
- **A chat can pass on your answer.** Its first line must say it is your answer or decision. A passed-on `ok: <reason>` also approves a rejected plan (tried). Why: your answers given in a chat should count. ([#4531](https://github.com/FriendlyInternet/nuxt-crouton/issues/4531), reply-record.mjs)
- **A chat's status note or claim note starts nothing.** A chat's line that starts with `**Worker:**` does start a new plan. Why: a claim note restarted the planner of #4604 for nothing. ([#4531](https://github.com/FriendlyInternet/nuxt-crouton/issues/4531), [#4645](https://github.com/FriendlyInternet/nuxt-crouton/issues/4645), comment-route.mjs)
- **Only some replies are saved in the Decisions list.** Saved: `Decision: …`, and on a held ticket `ok: …`, `not ok: …` and the bare `ok` above. Other text reaches only the next plan. Why: reviewers read the ticket, not the thread. ([#3054](https://github.com/FriendlyInternet/nuxt-crouton/issues/3054), [#3341](https://github.com/FriendlyInternet/nuxt-crouton/issues/3341), decision-line.mjs)
- **`not ok: use the old way` is saved as "use the old way".** The "not ok" is cut off (tried). Why: no reason found. (decision-line.mjs)
- **Asking for the missing mockup does not make one.** The reply starts a new plan, and the next review asks the same question. Only a bare `ok` stops it. Why: no reason found. (signoff-route.mjs, on-comment.yml)
- **If the ticket already has an open work PR, a reply with changes goes to that PR.** No new plan is made. Why (code comment): with an open PR, a change request means "change that PR". ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), on-comment.yml)
- **If the ticket has no start label and no hidden pipeline line, only an approval restarts the plan.** Other text goes to the AI that reads loose comments (tried). `ok: <reason>` on a rejected plan still works. Why (code comment): a ticket the pipeline does not own has nothing to resume. ([#2980](https://github.com/FriendlyInternet/nuxt-crouton/issues/2980), comment-route.mjs)
- **The blocked label stays on after your answer, also when the new plan is approved.** The ticket looks blocked while it is being built. Only `ok: <reason>` takes it off. Why (code comment): the block stays until the review decides. Why it stays after a go: no reason found. (on-comment.yml)

## From approved plan to build

A go adds the label `plan:approved`. Only the pipeline's own app can start a build with it.

- **The worker must build exactly this plan, and stop and ask if reality differs.** Only told. Why: no improvising. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-held.mjs)
- **The worker gets the plan that was approved.** That is the bot's plan with a bot go after it, or the newest one when you overruled the review. A ticket that had to wait its turn gets that plan too, unless it was reopened after the plan. Why: four tickets were built without their plan on 2 December. ([#4953](https://github.com/FriendlyInternet/nuxt-crouton/issues/4953), reviewed-plan.mjs)
- **A split plan first makes the follow-up ticket.** It goes under the same epic and starts when this one closes. It keeps only the package, app and type labels, plus the line that approves package changes. Why: you should not have to approve a split. ([#4184](https://github.com/FriendlyInternet/nuxt-crouton/issues/4184), plan-split.mjs)
- **That follow-up ticket never gets a ticket review.** The pipeline made it, so the gate lets it through. Why: no reason found. (ticket-review-gate.mjs)
- **If GitHub fails at a hand-over, the step is saved and tried again every hour.** After 24 hours it goes red. A saved label without a saved step is reported after 10 minutes. Only steps our bots saved count. Why: hand-overs got lost; #4182 stood still for 8 hours. ([#3306](https://github.com/FriendlyInternet/nuxt-crouton/issues/3306), [#4202](https://github.com/FriendlyInternet/nuxt-crouton/issues/4202), handoff-sweep.mjs)
- **One line per planned ticket is kept as a record.** It holds the number of plans and the last verdict. "Fix rounds" is always 0, and no script reads the lines. Why: to count whether planning first works. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), [#3457](https://github.com/FriendlyInternet/nuxt-crouton/issues/3457), plan-ledger.mjs)
