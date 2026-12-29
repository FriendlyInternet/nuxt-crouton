#!/usr/bin/env node
// comment-route.mjs — ONE decision for "what does this comment mean?" (#2890, epic #2889)
//
// WHY. Nine workflows each listened to `issue_comment`, so every comment started nine runs
// and eight exited — and each read the owner's `ok` its own way (one matched `ok` inside
// "look", one had no `ok` at all on an epic PR, and `lgtm` on an epic PR started two merges
// in parallel). on-comment.yml now wakes once; this file decides which single job acts.
// "Is it an approval" is isApproval() from approval.mjs — the only definition.
//
// Pure and Node-core-only; the workflow fetches the facts (PR head/base/draft) and passes them in.
//
// PRECEDENCE (first match wins, so a comment can never start two acting jobs):
//   owner screen (#3691): a 🎯/📐 comment from the Nuxt Harness app on a waiting item — a
//          status:blocked issue, or a PR whose SOURCE issue (`Closes #N`, passed in as
//          `pr.sourceIssue`) is status:blocked (scripts/lib/owner-screens.mjs) → resume on a pipeline-owned issue / revise on a
//          pi PR, else none. Checked BEFORE the bot drop, and it never reaches the approval,
//          quiz, test-card or interpret routes — it is feedback, never an `ok`.
//   claim (#4645): a comment carrying a chat's claim/release marker (scripts/lib/chat-claim.mjs isClaimComment) → none, before every issue/PR route below — it is bookkeeping posted from the owner's login, never an answer.
//   issue: owner `/fresh-branch` on an `epic` → fresh-branch (#3881) · /close-epic → close-epic · slash/rocket command → dispatch · quiz-shaped owner reply
//          (`1B 2A 3C`, `2 code`) → quiz-reply (before test-card/resume, so a quiz answer never
//          resumes, approves or re-plans anything; #3715) · `ok`/`not ok:` on a
//          status:to-test or status:failed card → test-card (#5067), unless the owner wrote it and
//          `issue.questionNewer` says an open worker/ticket-rewrite question is newer than the card, in which
//          case the record route below answers that question first and the card stays open (#5977) ·
//          a non-owner's reply on a status:blocked issue → none (owner = login, scripts/lib/owner.mjs, #4168) ·
//          a reply on a held question that carries a reply record (#4145): readReply() decides once —
//          owner `ok: <reason>` / approval on a twice-rejected plan → approve-plan / plan-needs-reason,
//          anything else it accepts → resume carrying `starts` (the re-plan step follows it) — on a pipeline-owned
//          issue, for an approval, or always for `answer-ticket-revise` (a ticket rewrite's question on an epic, #4957); a chat's
//          status note on a plan record (a 🤖 comment, not the owner's voice, no `**Worker:**` line) → none (#4531); no record,
//          or nothing it accepts → the record-less routes below ·
//          owner reply on a plan rejected twice → approve-plan (`ok: <reason>`) /
//          plan-needs-reason (bare approval) (#3272; other replies fall through to the re-plan) ·
//          status:blocked → resume (pipeline-owned tickets; else `interpret`) · an approval on an un-blocked issue → resume with
//          blocked=false (the job only explains the skipped approval)
//   PR:    approval on a draft → approve-draft · approval on a ready epic→main PR from the
//          owner → approve-epic · any other approval → automerge-go · a non-approval on a
//          pi/epic branch → revise
//
// `automerge-go` and `approve-epic` never both fire for one comment — that was the
// lgtm-on-an-epic-PR double merge.

import { pathToFileURL } from 'node:url'
import { isApproval, parseTestReply } from './approval.mjs'
import { isClaimComment } from './lib/chat-claim.mjs'
import { parseCommand, stripNonCommandRegions } from './comment-command.mjs'
import { routePrComment } from './revise-route.mjs'
import { isQuizReply } from './owner-quiz.mjs'
import { isOwnerScreenComment } from './lib/owner-screens.mjs'
import { parseOverride } from './lib/decision-line.mjs'
import { readReply, isStatusNote } from './lib/reply-record.mjs'
import { isOwner } from './lib/owner.mjs'

export const KINDS = [
  'approve-draft', 'approve-epic', 'approve-plan', 'automerge-go', 'close-epic',
  'dispatch', 'fresh-branch', 'interpret', 'plan-needs-reason', 'quiz-reply', 'resume', 'revise', 'test-card', 'none',
]

// Who may run a pipeline command or answer a test card. The OWNER is a login, not a role (isOwner, #4168).
const COLLABORATORS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

/** Whole-word `/close-epic` as a command (not mentioned in code or a quote). */
const CLOSE_EPIC = /(^|\s)\/close-epic(\s|$)/i

/** `/fresh-branch` alone on its own line (#3881) — never mid-sentence, in code or in a quote. */
const FRESH_BRANCH = /^\s*\/fresh-branch\s*$/im

/**
 * A ticket the pipeline owns: its body carries the hidden `<!-- pipeline:` marker, or it holds a
 * delegate-style label. Only those have a resume job that does something with a reply (#2980).
 */
export function isPipelineOwned({ body = '', labels = [] } = {}) {
  return String(body).includes('<!-- pipeline:') || labels.some(l => /^(delegate|delegate-pi|work-this)$/.test(l))
}

/**
 * Owner override on a plan held by two no-go verdicts (#3272; `issue.planHeld` from plan-held.mjs
 * holdFacts): `ok: <reason>` approves; a bare approval asks for the reason; anything else → null.
 */
function routeHeldPlan({ body, owner, ownerLogin, userLogin, issue, out, userType }) {
  if (!(out.blocked && issue.planHeld && owner)) return null
  if (parseOverride({ body, userLogin, owner: ownerLogin, userType })) return out('approve-plan', 'owner ok: <reason> on a twice-rejected plan')
  if (isApproval(body)) return out('plan-needs-reason', 'bare approval on a twice-rejected plan')
  return null
}

/**
 * A reply read against the issue's open reply record (#4145), or null (no record, nothing it
 * accepts, a non-owner on approve-plan / plan-needs-reason, or the resume gate fails) → today's routes.
 */
function routeRecord({ body, owner, ownerLogin, userLogin, issue, labels, out, userType, record }) {
  if (!record || !out.blocked) return null
  const { starts } = readReply(record, { body, userLogin, owner: ownerLogin, userType })
  // A chat's status note on a held plan must not fall through to the record-less resume (#4531).
  if (isStatusNote(record, { body, userLogin, owner: ownerLogin, userType })) return out('none', "a chat's status note on a held plan starts nothing")
  if (!starts) return null
  if (starts === 'approve-plan' || starts === 'plan-needs-reason') {
    return owner ? out(starts, `record: ${starts === 'approve-plan' ? 'ok: <reason>' : 'bare approval'} on a twice-rejected plan`) : null
  }
  // A ticket rewrite's question sits on an epic the pipeline does not own (#4957): the owner's answer still resumes it.
  if (starts === 'answer-ticket-revise') return { ...out('resume', "record: the owner's answer to a ticket review question"), starts }
  if (isPipelineOwned({ body: issue.body, labels }) || isApproval(body)) return { ...out('resume', 'record: a reply on a status:blocked issue'), starts }
  return null
}

/** An explicit command on an issue: /fresh-branch, /close-epic or a pipeline command; else null. */
function routeIssueCommand({ body, owner, collab, labels, out }) {
  const text = stripNonCommandRegions(body)
  if (owner && labels.includes('epic') && FRESH_BRANCH.test(text)) return out('fresh-branch', '/fresh-branch command')
  if (CLOSE_EPIC.test(text)) return out('close-epic', '/close-epic command')
  if (collab && parseCommand(body)) return out('dispatch', 'a pipeline command')
  return null
}

/** A collaborator's `ok` / `not ok` on an epic awaiting a test, or one marked failed (#5067). */
function isTestCardReply({ collab, labels, body }) {
  const awaiting = labels.includes('status:to-test') || labels.includes('status:failed')
  return Boolean(collab && awaiting && parseTestReply(body).result)
}

/** A reply to a test card (#5067); an open question newer than the card gets the owner's reply first and the card stays open (#5977). */
function routeTestCard(args, labels) {
  const newer = args.owner && args.issue.questionNewer ? routeRecord({ ...args, labels }) : null
  return newer || args.out('test-card', 'a reply to a test card')
}

/** Routing for a comment on a plain issue. */
function routeIssue(args) {
  const { body, owner, collab, issue, out } = args
  const labels = issue.labels || []
  const command = routeIssueCommand({ body, owner, collab, labels, out })
  if (command) return command
  if (isQuizReply(body)) {
    // owner-quiz-run.mjs reply() also checks the login is the pipeline owner; no quiz on the issue → it logs and exits.
    return owner ? out('quiz-reply', 'a reply to an owner quiz') : out('none', 'quiz-shaped reply from a non-owner')
  }
  if (isTestCardReply({ collab, labels, body })) return routeTestCard(args, labels)
  // Only the owner's reply answers a held question (#4168): anyone else's `ok` resumes nothing.
  if (out.blocked && !owner) return out('none', "only the owner's reply counts on a held question")
  const recorded = routeRecord({ ...args, labels })
  if (recorded) return recorded
  const held = routeHeldPlan(args)
  if (held) return held
  // A held ticket the pipeline does not own has nothing to resume: an approval still goes to the
  // resume job (it explains), any other owner comment falls through to `interpret`.
  if (out.blocked && (isPipelineOwned({ body: issue.body, labels }) || isApproval(body))) {
    return out('resume', 'a reply on a status:blocked issue')
  }
  if (isApproval(body)) return out('resume', 'an approval on an issue that is not blocked (explain only)')
  return out('none', 'no command, no card reply, issue not blocked')
}

/** Routing for an approval (`ok`/`lgtm`) on a PR. */
function routePrApproval({ owner, collab, pr, out }) {
  if (!collab) return out('none', 'approval from a non-collaborator')
  if (pr.state !== 'open') return out('none', 'PR is not open')
  if (pr.draft) return out('approve-draft', 'approval on a held draft PR')
  const epicToMain = pr.baseRef === 'main' && /^epic\//.test(pr.headRef || '')
  if (epicToMain && owner) return out('approve-epic', 'owner approval on an epic → main PR')
  return out('automerge-go', 'approval on a ready PR')
}

/**
 * @param {object} input
 * @param {{body:string, authorAssociation?:string, userType?:string, performedViaGithubApp?:string|null, appSlug?:string|null, userLogin?:string}} input.comment
 * @param {{number:number, isPr:boolean, labels?:string[], body?:string, planHeld?:boolean, questionNewer?:boolean}} input.issue
 *   `planHeld` and `questionNewer` come from plan-held.mjs holdFacts; `questionNewer` (#5977) — an open
 *   worker/ticket-rewrite question is newer than the test card — lets the owner's reply answer it before the card.
 * @param {{headRef:string, baseRef:string, draft:boolean, state:string, sourceIssue?:{number:number, labels:string[]}|null}} [input.pr]  required when issue.isPr
 * @param {string} [input.owner]  the owner's login (`vars.PIPELINE_OWNER`); empty → `pmcp` (#4168)
 * @param {object|null} [input.record]  the issue's open reply record (reply-record.mjs openRecord), or null
 * @returns {{kind:string, number:number, reason:string, blocked:boolean, starts?:string}}
 */
export function routeComment(input = {}) {
  const d = routeBase(input)
  if (d.kind === 'none' && isInterpretable(input)) return { ...d, kind: 'interpret', reason: 'an owner comment that matches no command' }
  return d
}

/** Owner-only, human, non-empty, not an approval / slash command / `> 🤖` agent comment; a PR must be open. */
function isInterpretable({ comment = {}, issue = {}, pr, owner } = {}) {
  const body = String(comment.body || '')
  if (!isOwner(comment, owner)) return false
  if (comment.performedViaGithubApp) return false // only the owner's own typed comments are interpreted
  const first = body.split('\n').find(l => l.trim()) || ''
  if (!first) return false
  if (/^>\s*🤖/u.test(first.trim())) return false
  if (/^\//.test(first.trim()) || isApproval(body)) return false
  if (issue.isPr && (!pr || pr.state !== 'open')) return false
  return true
}

/**
 * An owner-screen comment: resume a pipeline-owned issue, revise a pi PR, else nothing. Never an
 * approval. On a PR the wait is judged on `pr.sourceIssue` (the `Closes #N` issue), not the PR.
 */
function routeOwnerScreen({ comment, issue, pr, out }) {
  if (!issue.isPr) {
    return isPipelineOwned({ body: issue.body, labels: issue.labels || [] })
      ? out('resume', 'an owner-screen comment on a status:blocked issue')
      : out('none', "owner-screen comment on a ticket the pipeline doesn't own")
  }
  if (!pr) return out('none', 'PR facts missing')
  const r = routePrComment({
    pr: { headRef: pr.headRef, state: pr.state, sourceIssue: pr.sourceIssue ?? null },
    comment: { body: comment.body, authorAssociation: comment.authorAssociation, userType: comment.userType, appSlug: comment.appSlug, userLogin: comment.userLogin },
  })
  return r.revise ? out('revise', r.reason) : out('none', r.reason)
}

function routeBase({ comment = {}, issue = {}, pr, record = null, owner: ownerLogin } = {}) {
  const number = issue.number ?? 0
  const blocked = (issue.labels || []).includes('status:blocked')
  const out = (kind, reason) => ({ kind, number, reason, blocked })
  out.blocked = blocked
  const body = String(comment.body || '')
  const assoc = comment.authorAssociation
  const collab = COLLABORATORS.has(assoc)
  const owner = isOwner(comment, ownerLogin)

  // A 🎯/📐 owner-screen comment on a waiting item is the owner's answer (#3691) — before the bot drop.
  if (isOwnerScreenComment({ comment, issue, pr })) return routeOwnerScreen({ comment, issue, pr, out })
  if (comment.userType === 'Bot') return out('none', 'posted by a bot')
  // An App acting under a user identity is a bot too — except the Claude app, which the
  // interactive agent uses to post `**Worker:**` change requests as the owner (#3029).
  if (comment.performedViaGithubApp && comment.performedViaGithubApp !== 'Claude') return out('none', 'posted via a GitHub App')
  if (!body.trim()) return out('none', 'empty comment')
  // A chat's claim/release comment is posted from the owner's login but is bookkeeping, never an answer (#4645).
  if (isClaimComment(body)) return out('none', "a chat's claim or release comment starts nothing")

  if (!issue.isPr) return routeIssue({ body, owner, ownerLogin, userLogin: comment.userLogin, collab, issue, out, userType: comment.userType, record })

  if (!pr) return out('none', 'PR facts missing')
  if (isApproval(body)) return routePrApproval({ owner, collab, pr, out })
  const r = routePrComment({ pr: { headRef: pr.headRef, state: pr.state }, comment: { body, authorAssociation: assoc, userType: comment.userType } })
  if (r.revise || r.reply) return out('revise', r.reason)
  return out('none', r.reason)
}

// CLI: `node scripts/comment-route.mjs < facts.json` → prints the decision as JSON.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { readFileSync } = await import('node:fs')
  console.log(JSON.stringify(routeComment(JSON.parse(readFileSync(0, 'utf8')))))
}
