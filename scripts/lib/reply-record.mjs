// A machine-readable "reply record" on a held bot question (#4113).
//
// The record says which replies the question accepts and what each one starts, as one hidden
// line in the comment's leading marker block:
//
//   <!-- reply-record:v1 {"kind":"plan-question","question":"…","accepts":["ok","other"],"starts":{…}} -->
//
// Only the top block of hidden lines counts (see marker.mjs, #3359): a record quoted later in the
// body, inside a `> ` quote or a code block, is ignored. Only bot comments are read.
//
// A `worker-question` record (#4192) sits on the worker's build question, posted by
// scripts/lib/worker-question.mjs; the owner's first answer starts `answer-worker` (a revision,
// a restart or a re-plan; see answer-action.mjs, #5038).
// A `ticket-revise-question` record (#4957) sits on ticket-revise.yml's needs-owner hold; it
// opens and closes the same way, and the owner's first answer starts `answer-ticket-revise`.
//
// The router (comment-route.mjs) reads a reply against the open record once (`openRecord` +
// `readReply`, #4145) and passes on what it starts; the re-plan step follows that. `openRecordAt`
// also gives the record's comment index, for the receipt (#4207).
//
// Plan records follow the #4192 owner-voice rule too (#4531): a relayed `ok` is the owner's yes,
// a chat's status note starts nothing, a chat's `**Worker:**` line still asks for a re-plan.
import { leadingMarkers, markerValue } from './marker.mjs'
import { parseOverride, isOwnerVoice } from './decision-line.mjs'
import { isApproval, isBareApproval, isAgentComment } from '../approval.mjs'
import { stripGeneratedTrailer } from '../comment-command.mjs'
import { hasWorkerLine } from './chat-claim.mjs'
import { CARD_MARKER } from '../test-card.mjs'
import { isPipelineAuthor } from '../postmortem.mjs'

/** A plan-review verdict marker (moved here from plan-hold.mjs so plan-hold can import openRecord without a cycle). */
export const VERDICT = /<!--\s*plan-review-verdict:(go|no-go|needs-owner)\s*-->/

// `ok: <reason>` is an approval with a reason (the #3041 override), never a bare `ok`.
const OK_REASON = /^[ \t\r\n]*ok[ \t]*:/i

export const RECORD_PREFIX = '<!-- reply-record:v1 '
const SUFFIX = ' -->'

/** PURE. One-line marker for `record`. No `>` and no `--` survive inside the JSON, so the only `-->` is the end. */
export function recordMarker(record) {
  const json = JSON.stringify(record).replace(/>/g, '\\u003e').replace(/--/g, '-\\u002d')
  return `${RECORD_PREFIX}${json}${SUFFIX}`
}

/** PURE. The record in `body`'s leading marker block, or null (missing, bad JSON, not a plain object). */
export function readRecord(body) {
  const line = leadingMarkers(body).find((l) => l.startsWith(RECORD_PREFIX) && l.endsWith(SUFFIX))
  if (!line) return null
  try {
    const v = JSON.parse(line.slice(RECORD_PREFIX.length, line.length - SUFFIX.length))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

const isBot = (c) => c?.userType === 'Bot' || c?.user?.type === 'Bot'

/** PURE. The record of the newest bot comment that carries one, or null. A comment with no type is not read. */
export function newestRecord(comments) {
  const list = Array.isArray(comments) ? comments : []
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i]
    if (!isBot(c)) continue
    const r = readRecord(c?.body)
    if (r) return r
  }
  return null
}

const isHuman = (c) => c?.userType === 'User' || c?.user?.type === 'User'
const labelNames = (labels) => (Array.isArray(labels) ? labels : []).map((l) => (typeof l === 'string' ? l : l?.name))

/** `{ body, userType, userLogin }` from a comment in either shape (flat, or the REST `user` object). */
const who = (c) => ({ body: c?.body, userType: c?.userType ?? c?.user?.type, userLogin: c?.userLogin ?? c?.user?.login })

/**
 * PURE. The record a reply answers right now (#4145), or null. Only while the issue is held
 * (`status:blocked`). Walks newest → oldest; the first comment that is a plan-review verdict
 * (the same non-human filter `isPlanHold` uses) or a bot comment carrying a `worker-question`
 * record (#4192) decides:
 * - a verdict: its record when written by a bot and the plan is not approved (`plan:approved`
 *   ends plan questions), else null. A record on an older verdict is stale.
 * - a worker question, or a ticket rewrite's question (#4957): its record until the owner has answered it — any comment after it, other
 *   than the newest one (the reply being routed), that is the owner speaking (`isOwnerVoice`:
 *   typed, or relayed by a chat) closes it. A chat's status note neither answers nor closes it.
 * @param {{comments?: object[], labels?: Array<string|{name:string}>, owner?: string}} input
 */
export const openRecord = (input) => openRecordAt(input)?.record ?? null

/**
 * PURE. Same as `openRecord`, plus the index in `comments` of the comment carrying the record
 * (#4207, the reply receipt): `{ record, index }`, or null whenever `openRecord` is null.
 * @param {{comments?: object[], labels?: Array<string|{name:string}>, owner?: string}} input
 * @returns {{record: object, index: number}|null}
 */
export function openRecordAt({ comments, labels, owner } = {}) {
  const names = labelNames(labels)
  if (!names.includes('status:blocked')) return null
  const list = Array.isArray(comments) ? comments : []
  const at = list.findLastIndex((c) => isWorkerQuestion(c) || isTicketReviseQuestion(c) || isVerdict(c))
  if (at < 0) return null
  const c = list[at]
  const open = (isWorkerQuestion(c) || isTicketReviseQuestion(c)) ? !answeredAfter(list, at, owner) : isBot(c) && !names.includes('plan:approved')
  const record = open ? readRecord(c.body) : null
  return record ? { record, index: at } : null
}

/** The record kinds that ask the owner a question about a build or a ticket (not a plan verdict). */
const QUESTION_KINDS = ['worker-question', 'ticket-revise-question']

/**
 * PURE (#5977). True when the open question (a worker question or a ticket rewrite's question) is
 * newer than the newest pipeline test card, or no card exists. False when no such question is open.
 * The card is a comment carrying `CARD_MARKER` from a pipeline author (`isPipelineAuthor`).
 * @param {{comments?: object[], labels?: Array<string|{name:string}>, owner?: string}} input
 * @returns {boolean}
 */
export function questionNewer({ comments, labels, owner } = {}) {
  const hit = openRecordAt({ comments, labels, owner })
  if (!hit || !QUESTION_KINDS.includes(hit.record?.kind)) return false
  const list = Array.isArray(comments) ? comments : []
  const card = list.findLastIndex((c) => String(c?.body || '').includes(CARD_MARKER) && isPipelineAuthor({ user: { type: c?.userType ?? c?.user?.type, login: c?.userLogin ?? c?.user?.login } }))
  return hit.index > card
}

/** A bot comment whose record is a worker's question (#4192). */
const isWorkerQuestion = (c) => isBot(c) && readRecord(c?.body)?.kind === QUESTION_KINDS[0]
/** A bot comment whose record is ticket-revise.yml's needs-owner question (#4957). */
const isTicketReviseQuestion = (c) => isBot(c) && readRecord(c?.body)?.kind === QUESTION_KINDS[1]
/** A plan-review verdict comment (the same non-human filter `isPlanHold` uses). */
const isVerdict = (c) => !isHuman(c) && Boolean(markerValue(c?.body || '', VERDICT))
/** Did the owner speak after `at`, not counting the newest comment (the reply being routed)? */
const answeredAfter = (list, at, owner) => list.slice(at + 1, -1).some((x) => isOwnerVoice(who(x), owner))

/** The records a plan review holds on (#4531): they get the #4192 owner-voice rule too. */
const PLAN_KINDS = new Set(['plan-question', 'plan-rejected'])

/**
 * The words the owner said (#4531): a chat's relay of the owner's answer (`isOwnerVoice` on a 🤖
 * comment) with its leading header — every line up to and including the first 🤖 line — and the
 * generated trailer removed. Any other comment is returned as it is, so `isBareApproval` stays strict.
 */
export function ownerText(c) {
  if (!(isAgentComment(c.body) && isOwnerVoice(c, c.owner))) return c.body
  const lines = String(c.body).split('\n')
  const at = lines.findIndex((l) => l.trim())
  return stripGeneratedTrailer(lines.slice(at + 1).join('\n'))
}

/**
 * PURE. A chat's status note on a held plan (#4531): a 🤖 comment on a plan record that is not the
 * owner speaking (`isOwnerVoice`) and does not address the worker. A `**Worker:** …` line is a
 * change request, as everywhere else in the repo (`hasWorkerLine`), so it still re-plans.
 * @param {object|null} record
 * @param {{body?: string, userLogin?: string, owner?: string, userType?: string}} c
 */
export function isStatusNote(record, comment) {
  const c = asReply(comment)
  return PLAN_KINDS.has(record?.kind) && isAgentComment(c.body) && !isOwnerVoice(c, c.owner) && !hasWorkerLine(c.body)
}

const FORMS = {
  'ok: <reason>': (c) => parseOverride(c) !== null,
  ok: (c) => { const t = ownerText(c); return isBareApproval(t) && !OK_REASON.test(t) },
  approval: (c) => isApproval(ownerText(c)),
}

/**
 * PURE. Which accepted form a reply is, and what it starts (#4145). Walks `record.accepts` in
 * order. On a `plan-rejected` record an approval or an `ok:`-shaped reply is never `other`
 * (today's isPlanHold does not re-plan it): `{ form: null, starts: null }`. On a
 * `worker-question` record only the owner speaking (`isOwnerVoice`) is read at all (#4192).
 * On a plan record (#4531) the same rule: a chat's relay of the owner's answer is read as the
 * owner's words (a relayed `ok` is the `ok` form), a chat's status note (`isStatusNote`) starts
 * nothing, and a chat's `**Worker:**` request reads as `other` (a re-plan with feedback).
 * @param {object|null} record
 * @param {{body?: string, userLogin?: string, owner?: string, userType?: string}} comment
 * @returns {{form: string|null, starts: string|null}}
 */
export function readReply(record, comment) {
  const c = asReply(comment)
  if (!Array.isArray(record?.accepts)) return { form: 'other', starts: null }
  if (isUnheard(record, c)) return NOTHING
  const form = record.accepts.find((f) => matchesForm(record, f, c))
  if (form === undefined || (form === 'other' && rejectedApproval(record, c))) return NOTHING
  return { form, starts: record.starts?.[form] ?? null }
}

const NOTHING = Object.freeze({ form: null, starts: null })

/** The four fields a reply is read by, `body` always a string. */
function asReply(comment) {
  const { body, userLogin, owner, userType } = comment || {}
  return { body: String(body || ''), userLogin, owner, userType }
}

/** Not read at all: a worker's question is answered only by the owner speaking (#4192); a chat's status note on a held plan is not the owner's answer either (#4531). */
const isUnheard = (record, c) => (record.kind === 'worker-question' && !isOwnerVoice(c, c.owner))
  || (record.kind === 'ticket-revise-question' && !isOwnerVoice(c, c.owner)) || isStatusNote(record, c)

/** `other` takes anything; a named form must match its test in `FORMS`. */
const matchesForm = (record, form, c) => form === 'other' || Boolean(FORMS[form]?.(c))

/** On a `plan-rejected` record an approval or an `ok:`-shaped reply is never `other`. */
function rejectedApproval(record, c) {
  if (record.kind !== 'plan-rejected') return false
  const t = ownerText(c)
  return isApproval(t) || OK_REASON.test(t)
}
