# Replies, chats and labels

"Tried" means the real function was run with test input. "Held" means the ticket has the label `status:blocked`.

## Who counts as you

Every new comment goes to one workflow, on-comment.yml. A script, comment-route.mjs, picks one meaning and one job acts on it.

- **One reader for all comments.** The first rule that fits wins. Why: nine workflows read every comment, your `ok` was read four ways, and one `lgtm` started two merges. ([#2890](https://github.com/FriendlyInternet/nuxt-crouton/issues/2890), comment-route.mjs)
- **You are one GitHub login.** It is `pmcp`, unless a repo setting says otherwise. Your role on the repo does not count. Why: the same reply showed a different role depending on who read it, and anyone's reply could re-plan a held plan. ([#4168](https://github.com/FriendlyInternet/nuxt-crouton/issues/4168), lib/owner.mjs)
- **Some things still go by role.** Any collaborator can give a start command, release a draft PR with `ok`, answer a test card, or send a PR back to the worker. Merging on an `ok` needs your login. Why: no reason found for keeping both tests. (comment-route.mjs, revise-route.mjs)
- **On a held ticket only you are heard.** Someone else's `ok` does nothing, except as a test card answer or a command. Why: see [#4168](https://github.com/FriendlyInternet/nuxt-crouton/issues/4168). (comment-route.mjs)
- **Bots are ignored, with two exceptions.** Chats posting through the Claude app are read. So is a comment from your own screens that starts with the preview (🎯) or diagram (📐) sign, while the ticket is held. That counts as feedback, never as `ok`. Why: chat requests were dropped ([#3029](https://github.com/FriendlyInternet/nuxt-crouton/issues/3029)); you answer on your screens more than by typing ([#3691](https://github.com/FriendlyInternet/nuxt-crouton/issues/3691)). (lib/owner-screens.mjs)
- **A chat can speak for you on a held question.** Its robot header must say "owner decision", or "answer" or "decision" in the context part. Code cannot check that you said it. Tried: a relayed `ok: reason` also approves a rejected plan. It never counts as `ok` on a PR. Why: your answer, passed on by a chat, was lost. ([#4192](https://github.com/FriendlyInternet/nuxt-crouton/issues/4192), [#4531](https://github.com/FriendlyInternet/nuxt-crouton/issues/4531), lib/decision-line.mjs)

## What counts as yes

- **`ok` must be the whole reply.** Punctuation or an emoji after it is fine. `ok thanks`, `yes`, `okay`, `go ahead` and a thumbs-up do not count. Why: your choice B of 27 Oct, one yes-word; "ok, but change X" must not merge. ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), approval.mjs)
- **Old yes-words still work, and are looser.** A line that starts with `lgtm`, `approve` or `approved` counts, whatever follows. Tried: `lgtm, but rename X` counts as yes on a PR. A line of only check marks counts too. Why: the word must open a line, so "I wouldn't lgtm this" fails ([#2509](https://github.com/FriendlyInternet/nuxt-crouton/issues/2509)); the check mark was added as the yes for held drafts ([#2051](https://github.com/FriendlyInternet/nuxt-crouton/issues/2051)). (approval.mjs)
- **Reactions do nothing.** Why: GitHub sends no signal for them. ([#572](https://github.com/FriendlyInternet/nuxt-crouton/issues/572), approval.mjs)
- **Quotes and code are skipped.** Why: writing about a command used to run it. ([#2004](https://github.com/FriendlyInternet/nuxt-crouton/issues/2004), comment-command.mjs)
- **A robot comment is never your `ok` on a PR.** This works only if the robot header is on the very first line. Why (code comment): an agent quoting "lgtm" must not decide for you. (approval.mjs)

## Your reply on a pull request

- **`ok` on a draft releases it.** The PR becomes ready and the hold on its ticket goes off. It does not merge yet. This is the only `ok` that ticks "Owner ok" in the ticket's checklist. Why: a held draft had no way out. ([#2051](https://github.com/FriendlyInternet/nuxt-crouton/issues/2051), on-comment.yml approve-draft)
- **`ok` on an epic PR into main merges it.** Every check must be green, except one that was also red on main. If CI Gate or E2E Gate is red, the fix bot starts and your `ok` stays; if only another check is red, you get a note naming it to fix or re-run. If one is still running, it waits. Conflicts go to the conflict resolver. Why: your `ok` should be the only step. ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832), [#3105](https://github.com/FriendlyInternet/nuxt-crouton/issues/3105), [#5008](https://github.com/FriendlyInternet/nuxt-crouton/issues/5008), on-comment.yml approve-epic)
- **`ok` on any other ready PR asks the merge check again.** That check decides. Why: a green PR approved afterwards never merged. ([#3058](https://github.com/FriendlyInternet/nuxt-crouton/issues/3058), on-comment.yml automerge-go)
- **Any other text on a pipeline PR sends it to the worker.** This covers `not ok: ...`, `ok, but ...` and also `thanks!` (tried). It works on `work-` and epic branches. Why: your feedback changed nothing. ([#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446), revise-route.mjs)
- **A later comment from your account cancels your `ok`.** Any comment that is not a yes does this, `thanks!` included (tried). So does a chat comment without the robot header on line one. A new worker commit cancels it too, and the PR then says so. Fix-bot commits and merge commits do not. Why: a reply with a change must not merge ([#2832](https://github.com/FriendlyInternet/nuxt-crouton/issues/2832)); the note exists because [#4654](https://github.com/FriendlyInternet/nuxt-crouton/issues/4654) sat for hours ([#4815](https://github.com/FriendlyInternet/nuxt-crouton/issues/4815)). For the chat comment: no reason found. (lib/owner-merge-go.mjs)

## Your reply on a held ticket

- **Plan question, `ok`.** It is written under Decisions as your yes, and the planner runs again. Why: your `ok` was dropped. ([#4082](https://github.com/FriendlyInternet/nuxt-crouton/issues/4082), plan-hold.mjs)
- **Plan question, anything else.** The planner runs again with your words. `lgtm, but ...` lands here, not under yes. Why: your answer restarted nothing. ([#3564](https://github.com/FriendlyInternet/nuxt-crouton/issues/3564), lib/reply-record.mjs)
- **Rejected plan, `ok: <reason>`.** The newest plan is built anyway. Your reason is posted by the bot and noted on the epic. A bare `ok` gets a request for the reason, and the hold stays. Why: you wanted a way to push such a plan forward. ([#3272](https://github.com/FriendlyInternet/nuxt-crouton/issues/3272), plan-held.mjs)
- **Rejected plan, anything else.** The planner runs again with your words. If it posts nothing, you are told. The hold stays until the review decides. Why: runs ended green with nothing posted. ([#3116](https://github.com/FriendlyInternet/nuxt-crouton/issues/3116), plan-hold.mjs)
- **A worker's question.** Your first answer re-runs the worker on its open PR. An `ok` on an approval question merges the PR instead. If there is no PR yet, an `ok` starts the build again, and any other answer re-plans with your words. Why: the answer on [#3982](https://github.com/FriendlyInternet/nuxt-crouton/issues/3982) was lost, and on [#2604](https://github.com/FriendlyInternet/nuxt-crouton/issues/2604) an `ok` started nothing. ([#4192](https://github.com/FriendlyInternet/nuxt-crouton/issues/4192), [#5038](https://github.com/FriendlyInternet/nuxt-crouton/issues/5038), lib/answer-action.mjs)
- **A mockup or design hold.** Any reply takes the hold off and runs the splitter again. It reads your reply and either changes the design or splits the work. Why: `lgtm` on a design used to lead nowhere. ([#1828](https://github.com/FriendlyInternet/nuxt-crouton/issues/1828), [#3238](https://github.com/FriendlyInternet/nuxt-crouton/issues/3238), on-comment.yml)
- **A build review hold, or a fix bot that gave up.** Text re-runs the worker on the open PR. `ok` follows the next rule. Why: see [#2446](https://github.com/FriendlyInternet/nuxt-crouton/issues/2446). (on-comment.yml resume)
- **`ok` on a held ticket can merge its PR.** The PR must be linked and go into an epic branch. CI Gate must be green and nothing red. A general Claude run goes first. No build review is needed, and a draft is merged too. Why: approved work stalled ([#572](https://github.com/FriendlyInternet/nuxt-crouton/issues/572)); an `ok` once merged a red PR ([#4038](https://github.com/FriendlyInternet/nuxt-crouton/issues/4038)). An `ok` to a worker's approval question only goes through this merge step; to any other worker question it re-runs the worker and still reaches this step ([#5038](https://github.com/FriendlyInternet/nuxt-crouton/issues/5038)). (lib/pr-merge-gate-io.mjs)
- **All other held tickets get a general Claude run.** It is told to use your answer, take the hold off and continue the split. This needs a pipeline ticket (one with a hidden pipeline line or a start label). Other text goes to the AI reader. A ticket-review hold or a parked ticket lands here too; nothing restarts the ticket review. Why: no reason found for using it as the catch-all. (on-comment.yml resume)
- **A run that did nothing goes red.** The hold is put back, so you can reply again. A run cut off after 30 minutes says so. Why: a green run hid an empty result ([#603](https://github.com/FriendlyInternet/nuxt-crouton/issues/603)); a lost hold locked the ticket for good ([#1665](https://github.com/FriendlyInternet/nuxt-crouton/issues/1665)). (on-comment.yml resume)
- **The question shows how you were read.** One line is added under a plan or worker question, such as "read as yes". Each such question carries a hidden list of replies it accepts. Why: a misread reply stayed hidden for hours ([#4207](https://github.com/FriendlyInternet/nuxt-crouton/issues/4207)); two steps read your reply differently ([#4145](https://github.com/FriendlyInternet/nuxt-crouton/issues/4145)). (lib/reply-record.mjs)

## Your reply anywhere else

- **`ok` on a ticket that is not held starts nothing.** A note says what the ticket waits for, unless one was just posted. Why: an `ok` got silence. ([#4038](https://github.com/FriendlyInternet/nuxt-crouton/issues/4038), lib/skipped-approval.mjs)
- **Test card, `ok`.** Any line that starts with `ok` passes, even `ok but the button is broken`. The epic becomes verified. `lgtm` or a check mark does not work here. Any collaborator counts, and so does a chat's robot comment (tried). Why: you answer the card from your phone ([#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519), [#2540](https://github.com/FriendlyInternet/nuxt-crouton/issues/2540)). For accepting robot comments: no reason found. (handle-test-reply.mjs)
- **Test card, `not ok: note`.** The epic becomes failed and your note becomes a new ticket under it. That ticket gets `type:fix` only, so it does not start by itself. Why: your note should become work ([#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519)). (handle-test-reply.mjs)
- **Quiz answers.** `1B 2A 3C` or `2 code` from you is read as a quiz answer, also on a held ticket. It never approves or restarts anything. Why: to test the quiz with one short reply. ([#3715](https://github.com/FriendlyInternet/nuxt-crouton/issues/3715), owner-quiz-run.mjs)
- **`Decision: ...` is copied into the ticket.** It must open your comment, and it works on tickets, not PRs. On a held ticket `ok: ...` and `not ok: ...` are copied too. Why: reviewers overruled you because they never saw your comments. ([#3054](https://github.com/FriendlyInternet/nuxt-crouton/issues/3054), lib/decision-line.mjs)

## The AI comment reader

It reads your own typed comments that fit no rule. Comments sent through the Claude app are skipped.

- **It picks one action.** Send the PR to the worker, start the ticket, give a fresh review, answer, ask back, ask for confirmation, or ignore. Why: plain words did nothing. ([#2980](https://github.com/FriendlyInternet/nuxt-crouton/issues/2980), comment-interpret.mjs)
- **It never merges, closes, deletes or deploys.** It only says "Reply `ok` to confirm". Nothing stores what you confirm, so that `ok` follows the normal rules above. Why: safety sits in code, not in the prompt. ([#2980](https://github.com/FriendlyInternet/nuxt-crouton/issues/2980), comment-interpret.mjs)
- **It cannot free a held ticket.** "Start" or "plan again" there becomes a request to confirm. "Plan again" elsewhere becomes a question, so it never re-plans. Why (code comment): a hold must not go off without an `ok`. (comment-interpret.mjs)
- **The model has no write access, and its text cannot ping.** Why: it reads text written by anyone. ([#3068](https://github.com/FriendlyInternet/nuxt-crouton/issues/3068), on-comment.yml)

## Commands you can type

Start commands work on tickets, not on PRs. They must start a line. A chat's robot comment can give them too (tried).

- **`/build` or `/work` adds `work-this`.** Why: there was no typed way to reach the worker. ([#2010](https://github.com/FriendlyInternet/nuxt-crouton/issues/2010), comment-command.mjs)
- **`/plan`, `/delegate`, `/deploy` or a line of only rockets starts the splitter.** `/deploy` deploys nothing. `/plan-pi` and `/delegate-pi` do the same through another label. If the ticket already has a work branch, all of these go to the worker. Why: work in progress must be finished, not split again ([#2010](https://github.com/FriendlyInternet/nuxt-crouton/issues/2010)). For `/deploy`: no reason found. (comment-command.mjs)
- **`/close-epic` closes a finished epic.** It needs write access and works in the middle of a sentence too. All tickets must be closed. If the postmortem is missing, it starts that first. It overrides steps that stand only in the epic's text. Why: closing must not skip the postmortem. ([#856](https://github.com/FriendlyInternet/nuxt-crouton/issues/856), [#3425](https://github.com/FriendlyInternet/nuxt-crouton/issues/3425), [#4936](https://github.com/FriendlyInternet/nuxt-crouton/issues/4936), close-epic.mjs)
- **`/fresh-branch` sets an epic's old branch aside.** Only you, alone on a line, on an epic. It refuses while PRs still use the branch. Why: fixing this by hand was fragile. ([#3881](https://github.com/FriendlyInternet/nuxt-crouton/issues/3881), fresh-epic-branch.mjs)

## Rules for chats

- **A chat plans and hands off.** It does not code, commit or merge. Only told. Why: all changes should pass where traffic control sees them. ([#2785](https://github.com/FriendlyInternet/nuxt-crouton/issues/2785), AGENTS.md)
- **Each chat has an id and a color.** The id is the first 6 characters of its session id. A script proposes one of 20 colors and you say yes. If two chats pick the same one, the older comment on [#3999](https://github.com/FriendlyInternet/nuxt-crouton/issues/3999) wins. A color is never freed by time. Why: all chats post as you. ([#3996](https://github.com/FriendlyInternet/nuxt-crouton/issues/3996), [#4627](https://github.com/FriendlyInternet/nuxt-crouton/issues/4627), chat-color.mjs)
- **No color, no claim and no start.** Why: every claim should show a color you said yes to. ([#4668](https://github.com/FriendlyInternet/nuxt-crouton/issues/4668), claim.mjs)
- **A chat claims what it drives.** A claim on an epic covers its tickets. It ends on release, when the ticket closes, or after 24 hours without a word from that chat there. Why: one chat started [#3988](https://github.com/FriendlyInternet/nuxt-crouton/issues/3988) and [#3953](https://github.com/FriendlyInternet/nuxt-crouton/issues/3953), which were not its to start. ([#3996](https://github.com/FriendlyInternet/nuxt-crouton/issues/3996), lib/chat-claim.mjs)
- **The list on [#3999](https://github.com/FriendlyInternet/nuxt-crouton/issues/3999) writes itself.** Color and claim commands rewrite it. Why: no chat has to keep it by hand. ([#4699](https://github.com/FriendlyInternet/nuxt-crouton/issues/4699), chat-color.mjs)
- **A chat note on a held ticket can start work.** Tried: on a plan question a note with the robot header on line one starts nothing. With the type sign first, as the owner-brief rule asks, it re-runs the planner. On every other held pipeline ticket even a correct note counts as a reply and starts the resume job. Claim notes are skipped. Why: plan notes and claims were fixed after wasted runs ([#4531](https://github.com/FriendlyInternet/nuxt-crouton/issues/4531), [#4645](https://github.com/FriendlyInternet/nuxt-crouton/issues/4645)); for the rest no reason found. (comment-route.mjs)
- **A chat note on a PR does nothing without a `**Worker:**` line.** With that line the worker runs again. An action note without it gets a "not sent" reply. With the type sign first, any note starts the worker (tried). Why: chat requests never reached the worker ([#2453](https://github.com/FriendlyInternet/nuxt-crouton/issues/2453)); a silent skip cost 30 minutes ([#2707](https://github.com/FriendlyInternet/nuxt-crouton/issues/2707)). (revise-route.mjs)

## Checks that stop a chat

These are hooks: small checks that run before a chat's action. The three comment checks see only comments posted through the GitHub connector. The chat skills tell chats to use `gh api`, which skips them.

- **Robot header.** It must be in the first three lines, with the chat's color and id. If the color cannot be looked up, only the id is checked. Why: comments look like yours. ([#4678](https://github.com/FriendlyInternet/nuxt-crouton/issues/4678), require-comment-provenance.mjs)
- **Short message.** A robot comment needs one of six type signs, at most 700 visible characters and 10 lines. A "done" message may not ping you. Folded text is free. Why: you read many threads on a phone. ([#2081](https://github.com/FriendlyInternet/nuxt-crouton/issues/2081), require-owner-brief.mjs)
- **Live PR.** The "You:" line may not point to a closed or merged PR. Why: a chat sent you to [#2039](https://github.com/FriendlyInternet/nuxt-crouton/issues/2039), already merged. ([#2111](https://github.com/FriendlyInternet/nuxt-crouton/issues/2111), require-live-review-target.mjs)
- **Claimed tickets.** A chat may not start, unblock or send a `**Worker:**` line on another chat's ticket. No chat may start a ticket whose `Blocked-by:` is open, or put a ticket already being built under an epic without claiming it. Ticket numbers must be written out. Every ticket in the command is checked, including several tickets in one `gh issue edit` and several commands joined with `&&`, so one unclaimed ticket can't carry a claimed one through. This one also sees `gh` commands. If GitHub cannot be read, the action is allowed. Why: see [#3996](https://github.com/FriendlyInternet/nuxt-crouton/issues/3996), [#4517](https://github.com/FriendlyInternet/nuxt-crouton/issues/4517) and [#4521](https://github.com/FriendlyInternet/nuxt-crouton/issues/4521). (require-unclaimed.mjs)
- **New tickets.** The text needs a `Dedup-checked:` line, and an epic needs test steps. It cannot check that a search was done. Connector only. Why: duplicate epics. ([#297](https://github.com/FriendlyInternet/nuxt-crouton/issues/297), [#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519), require-issue-dedup.mjs)
- **Shared packages.** Editing `packages/` is refused until that package is on an approval list, in a file or a session setting. Shell edits are not seen. Why: shared code reaches every app; one yes per epic is enough ([#350](https://github.com/FriendlyInternet/nuxt-crouton/issues/350)). (gate-package-edits.sh)
- **Spec sign-off.** A spec entry cannot be "settled" with an empty sign-off. Any text passes. Why (code comment): an agent must not call its own work done. (gate-spec-signoff.mjs)
- **Session start.** Not a stop: it tells the chat its id, and to propose a color first. Only told. Why: see [#4627](https://github.com/FriendlyInternet/nuxt-crouton/issues/4627). (session-start.sh)

## The chat skills

These live in your Claude account, not in the repo. All of this is only told.

- **Setup.** Attach the repo, pick a color, one topic, show drafts, post after your yes. Why: no reason found.
- **Hourly check.** Every chat checks its own work each hour. Why: you should never have to type "check".
- **Night run.** One check an hour and one report at 08:30. A chat may re-run a job, do one fix round per PR, and start an already approved ticket. It may not post `ok` or an owner answer. Why: nobody can answer at night. (crouton-night-run)
- **Orchestrator.** It watches, sorts and writes prompts; it does not take up work (your rule of 30 Nov).
- **Cleanup.** After your yes it removes the chat's checks, claims, [#3999](https://github.com/FriendlyInternet/nuxt-crouton/issues/3999) entry and notes. Why: nothing should be left for another chat to trip over.
- **Mockup.** Before and after side by side, in the dark style. Why: you judge from a picture on your phone. (before-after-mockup)

## Labels that start or steer work

When a ticket closes, every label starting with `status:` is removed.

- **`work-this`: start this.** Added by you, a chat, a command or the pipeline. Removed while a ticket is parked or waits for its ticket review, then put back. Nothing removes it when the work is done. Read by the label router, traffic control and the chat check. Why: four labels could start work. ([#3208](https://github.com/FriendlyInternet/nuxt-crouton/issues/3208), label-router.yml)
- **`delegate`: to the splitter.** Added by commands, the comment reader and the pipeline. Added by hand it starts nothing. Removed only to add it again. Read by the label router and traffic control. Why: see [#3208](https://github.com/FriendlyInternet/nuxt-crouton/issues/3208). (label-router.yml)
- **`delegate-pi`: also to the splitter.** Same as `delegate`; a reply on a design hold adds it too. Why: see [#3208](https://github.com/FriendlyInternet/nuxt-crouton/issues/3208). (label-router.yml)
- **`plan-first`: plan before building.** Added and removed by hand. Read by the label router. Why: to force a plan on a small ticket. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-routing.json)
- **`no-plan`: skip the plan.** Added and removed by hand. It wins over `plan-first`. Read by the label router. Why: to build directly. ([#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757), plan-routing.json)
- **`urgent`: skip the queue.** Added and removed by hand. Read by traffic control when a run starts. A parked ticket goes first in line but still waits for a free place. Why: in a burst an urgent ticket should start at once. ([#3403](https://github.com/FriendlyInternet/nuxt-crouton/issues/3403), traffic-control.mjs)
- **`epic`: a ticket with tickets under it.** Added by the author or the splitter. Nothing removes it. Read by the router, the closing steps and the test card. Why: big work is split, not built. ([#3208](https://github.com/FriendlyInternet/nuxt-crouton/issues/3208), epic-route.mjs)
- **`pipeline:v1`: the newer epic branch type.** Added by hand, or by the pipeline when v1 is the default. Nothing removes it. Read when the branch is made. Why: GitHub does the waiting for merges. ([#3501](https://github.com/FriendlyInternet/nuxt-crouton/issues/3501), lib/pipeline-version.mjs)
- **`tickets:rolling`: one ticket at a time.** Added by the splitter, or by hand on an old epic. Nothing removes it. Read by the ticket review and closing steps. Why: epics stalled when all tickets were written up front. ([#3846](https://github.com/FriendlyInternet/nuxt-crouton/issues/3846), lib/epic-steps.mjs)

## Labels that say wait

- **`status:blocked`: waiting.** Meant for "waiting for your reply", but parked tickets get it too. Added by plan, ticket and build reviews, worker questions, design holds, conflict questions, held drafts, the fix bot and traffic control. Removed by your `ok` on the draft or through the merge step, `ok: <reason>`, a reply on a design hold, the general run, the queue, or closing the held PR. A plan go or a worker's answer does not remove it. Read by the comment router, traffic control, the chat check and the status app. Why: see [#1665](https://github.com/FriendlyInternet/nuxt-crouton/issues/1665) and [#2083](https://github.com/FriendlyInternet/nuxt-crouton/issues/2083). (on-issue-close.yml lists the removers)
- **`traffic:waiting`: parked in the queue.** Added by traffic control together with `status:blocked`. Removed by it when the ticket starts. Read by traffic control and the status app. Why: tickets on the same package collided. ([#2786](https://github.com/FriendlyInternet/nuxt-crouton/issues/2786), traffic-control.mjs)
- **`handoff:pending`: GitHub refused a step.** Added by the hand-off script, removed after the hourly retry works. Read by that retry, which goes red after 24 hours. Why: steps were lost on GitHub's limit. ([#3306](https://github.com/FriendlyInternet/nuxt-crouton/issues/3306), handoff-sweep.mjs)
- **`claimed`: a chat drives this.** Added by the claim command, removed only by its release command or the cleanup skill. It stays on after the claim runs out. Read by the [#3999](https://github.com/FriendlyInternet/nuxt-crouton/issues/3999) list and the status app; the chat check reads the comment instead. Why: see [#3996](https://github.com/FriendlyInternet/nuxt-crouton/issues/3996). (claim.mjs)
- **`status:in-progress`: work started.** Set by the old worker agent and by hand; the current worker never sets it. A daily job sets or removes it on epics. Read by the double-start check, traffic control and the status board. Why: no reason found. (label-ready-epics.mjs)
- **`status:needs-merge`: waits for a human to merge.** Nothing adds it any more: the merge check's hold note was removed in [#5000](https://github.com/FriendlyInternet/nuxt-crouton/issues/5000), when workflow files started merging on the build review's go. Older PRs may still carry it; nothing removes it from a PR. Read by the merge check, the epic status comment and the status app. Why: "answer me" and "merge me" looked the same. ([#2083](https://github.com/FriendlyInternet/nuxt-crouton/issues/2083), automerge-epic-subpr.yml)

## Labels that record a review or a test

- **`plan:approved`: build this plan.** Added by the plan review on a go, or by your `ok: <reason>`. Removed before each new verdict. Read by the label router, which starts the build only when the pipeline adds it. Why: no code before a checked plan. ([#2756](https://github.com/FriendlyInternet/nuxt-crouton/issues/2756), on-comment.yml)
- **`plan:unverified`: the problem could not be reproduced.** Added after such a plan. Nothing removes or reads it. Why: no reason found. (work-issue-pidev.yml)
- **`tickets:approved`: the epic's tickets passed review.** Added on a go and removed before each verdict by the ticket review. Read by the splitter. Why: wrong instructions were built. ([#2776](https://github.com/FriendlyInternet/nuxt-crouton/issues/2776), ticket-review-actions.mjs)
- **`steps:approved`: the step list passed review.** Added on a go and removed on any other step-list verdict. Read by the ticket review; tickets start only with it. Why: see [#3846](https://github.com/FriendlyInternet/nuxt-crouton/issues/3846). (ticket-review-actions.mjs)
- **`build:approved`: the PR passed build review.** Added on a go, removed before the next verdict. Read by the merge check and traffic control. Why: catch mistakes made while building. ([#2777](https://github.com/FriendlyInternet/nuxt-crouton/issues/2777), build-review.yml)
- **`packages:approved`: this package change is meant.** Added and removed by hand, on a PR. Read by the packages check. Why: package changes could reach main unseen. ([#1611](https://github.com/FriendlyInternet/nuxt-crouton/issues/1611), packages-guard.mjs)
- **`status:to-test`: waiting for your test.** Added with the test card, removed by your answer. Read by the comment router, auto-close and the status app. Why: see [#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519). (post-test-card.mjs)
- **`status:verified`: you said ok.** Added by your answer. Removed on close. Read by auto-close. Why: see [#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519). (handle-test-reply.mjs)
- **`status:failed`: you said not ok.** Added by your answer. Removed when the fix is on staging and a new card is posted, or by your `ok` (which also lifts the hold). A `not ok` while it is on makes another fix task ([#5067](https://github.com/FriendlyInternet/nuxt-crouton/issues/5067)). Read by the test card and auto-close. Why: see [#2519](https://github.com/FriendlyInternet/nuxt-crouton/issues/2519). (handle-test-reply.mjs)
- **`status:needs-postmortem`: tickets closed, postmortem missing.** Added by a daily job, removed by it or by the postmortem. Read by the digests. Why: finished epics stayed open unseen. ([#763](https://github.com/FriendlyInternet/nuxt-crouton/issues/763), label-ready-epics.mjs)
- **`status:ready-to-close`: postmortem done.** Added by the postmortem or the daily job, removed on close. Read by `/close-epic`. Why: see [#763](https://github.com/FriendlyInternet/nuxt-crouton/issues/763). (close-epic.mjs)
- **`ui-approved`: a note only.** No script adds, removes or acts on it. Why: kept as a digest badge, by its own description. ([#572](https://github.com/FriendlyInternet/nuxt-crouton/issues/572), labels.yml)

## Labels about failures and reports

- **`ci-fix-attempts:1`, `:2`, `:3`: tries used by the fix bot.** The fix bot adds them and replaces the old one. Read by the fix bot, which stops at 3, and the PR status comment. Why: stop guessing and ask you. ([#338](https://github.com/FriendlyInternet/nuxt-crouton/issues/338), fix-ci-on-failure.yml)
- **`main-red`: the same check also fails on the base branch.** The fix bot adds it and skips the PR. It is only removed to be added again. Nothing reads it. Why: the bot spent its tries on faults the PR did not cause. ([#3270](https://github.com/FriendlyInternet/nuxt-crouton/issues/3270), fix-ci-on-failure.yml)
- **`post-merge-red`: main's CI or E2E broke.** On the alarm ticket. Nothing removes it; the ticket closes when those jobs pass again. Read by the alarm. Why: nobody saw a red main for hours. ([#4784](https://github.com/FriendlyInternet/nuxt-crouton/issues/4784), report-failed-deploy.yml)
- **`transient-infra`: a passing outage.** Added to the alarm ticket, which then does not ping you. Nothing removes or reads it. Why: false alarms. ([#1639](https://github.com/FriendlyInternet/nuxt-crouton/issues/1639), deploy-failure-report.mjs)
- **`pipeline-review`: the review after every 10 closed epics.** Added by that job, which reads it to find the last one. Nothing removes it. Why: review by epic count, not by date (your words, 4 Nov). ([#3254](https://github.com/FriendlyInternet/nuxt-crouton/issues/3254), pipeline-review.mjs)
- **`loop-station-advisor`: the weekly advice ticket.** Added by the Monday job, which reads it to find the open one. Nothing removes it. Why: turn numbers into decisions. ([#933](https://github.com/FriendlyInternet/nuxt-crouton/issues/933), weekly.yml)

## Labels that only sort

No script removes these.

- **`type:fix`: a bug.** Added by the author, a failed test card or the alarm. Read by the label router: plan first. Why: see [#2757](https://github.com/FriendlyInternet/nuxt-crouton/issues/2757). (plan-routing.json)
- **`workflow`: a pipeline change.** Added by the author or a postmortem. Read by the label router: plan first; also by the status app's changelog. Why: [#3251](https://github.com/FriendlyInternet/nuxt-crouton/issues/3251) skipped the plan step. ([#3256](https://github.com/FriendlyInternet/nuxt-crouton/issues/3256), plan-routing.json)
- **`meta:agents`: agent tooling.** Added by the author, the alarm or the pipeline review. Read by the status app's changelog. Why: no reason found. (labels.yml)
- **`pkg:`, `app:`, `poc:` plus a name: the part it touches.** Added by the author; the alarm adds app and poc. Read by traffic control: the same part waits. A linked `pkg:` ticket also satisfies the packages check. Why: see [#2786](https://github.com/FriendlyInternet/nuxt-crouton/issues/2786) and [#1611](https://github.com/FriendlyInternet/nuxt-crouton/issues/1611). (traffic-control.mjs)
- **`worker:` and `sandbox:` plus a name: other parts.** Added by the author. Traffic control does not read them. Why: no reason found. (traffic-control.mjs)
- **`type:feat`: a new feature.** Added by the author. Read by the status app's changelog and the ticket review. Why: no reason found. (changelog-core.ts)
- **`type:docs`: text only.** Added by the author. If all of an epic's tickets are docs or chores, their ticket review is skipped. Why: no reason found. (lib/ticket-verdict.mjs)
- **`type:chore`: upkeep.** Same as `type:docs`. Why: no reason found. (lib/ticket-verdict.mjs)
- **`type:refactor` and `type:perf`: a rework, a speed-up.** Added by the author. Read by the ticket review as a change in behaviour. Why: no reason found. (lib/ticket-verdict.mjs)
- **`type:test`: tests.** Added by the author. No script found that acts on it. Why: no reason found. (labels.yml)
- **`security` and `sec:critical`, `sec:high`, `sec:medium`, `sec:low`: security findings.** Added by the red-team agent or by hand. No script found that acts on them. Why: no reason found. (labels.yml)
- **`a11y` and `frontend`: review findings.** Added by those agents or by hand. No script found that acts on them. Why: no reason found. (labels.yml)
- **`initiative`: a group of epics.** Added by hand. Read by the epic digest. Why: no reason found. (epic-digest/gather.mjs)
- **`spike`, `needs-triage`, `deps`: planning tags.** Added by hand. No script found that acts on them. Why: no reason found. (labels.yml)
