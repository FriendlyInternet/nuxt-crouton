// epic-on-main.mjs — is an epic's work on main? (#4912) Shared by epic-auto-close.mjs and
// post-test-card.mjs. An epic reaches main one of two ways:
//   1. its epic/<N>-… → main PR merged (the assemble PR), or
//   2. it never had an epic PR: every completed ticket's own `work-<n>` PR merged straight into main.
// epicOnMain() is pure; the find* helpers take their I/O injected (same shape as findFixDeployed),
// so every rule is testable without the network.

const isEpicHead = (p, n) => String(p?.head?.ref || '').startsWith(`epic/${n}-`)
const intoMain = p => (p.base?.ref ?? 'main') === 'main'
const isCompleted = s => s.state === 'closed' && s.state_reason === 'completed'

/** A ticket's merged work-<n> PRs. Re-checks the head: a PR that only mentions it never counts (#4912 T8). */
const mergedWorkPrs = (ticketPrs, n) => (ticketPrs?.[n] || []).filter(p => p.merged_at && p.head?.ref === `work-${n}`)

/** No epic PR: every completed ticket with a merged PR must have one into main (no-PR tickets are neutral). */
function viaTicketPrs(subIssues, ticketPrs) {
  const toMain = []
  let stuck = 0
  for (const s of (subIssues || []).filter(isCompleted)) {
    const merged = mergedWorkPrs(ticketPrs, s.number)
    const main = merged.filter(intoMain)
    toMain.push(...main)
    if (merged.length && !main.length) stuck++
  }
  const onMain = toMain.length > 0 && stuck === 0
  return { onMain, via: onMain ? 'ticket-prs' : null, prs: toMain, open: [] }
}

/**
 * @param {{ epicNumber: number, mainPrs?: object[], subIssues?: object[], ticketPrs?: Record<string, object[]> }} input
 *   mainPrs: the epic's epic/<N>- PRs (base main) · ticketPrs: { [ticket]: PRs whose head is work-<ticket> }
 * @returns {{ onMain: boolean, via: 'epic-pr'|'ticket-prs'|null, prs: object[], open: object[] }}
 *   prs: the merged PRs that put the work on main · open: still-open epic→main PRs
 */
export function epicOnMain({ epicNumber, mainPrs = [], subIssues = [], ticketPrs = {} } = {}) {
  const epic = (mainPrs || []).filter(p => isEpicHead(p, epicNumber) && intoMain(p))
  const mergedEpic = epic.filter(p => p.merged_at)
  if (mergedEpic.length) return { onMain: true, via: 'epic-pr', prs: mergedEpic, open: [] }
  const open = epic.filter(p => p.state === 'open')
  if (open.length) return { onMain: false, via: null, prs: [], open }
  return viaTicketPrs(subIssues, ticketPrs)
}

/**
 * The epic's epic/<N>- → main PRs, found from the epic's own timeline (the assemble PR references
 * the epic) — not from a page of the newest PRs into main, which loses older epics.
 *   timeline(n) → EVERY event of issue n's timeline (all pages — an epic PR can sit on page 2)
 *   pull(n) → the PR object
 */
export async function findEpicPrs({ epicNumber, timeline, pull }) {
  const seen = new Set()
  const found = []
  for (const ev of (await timeline(epicNumber)) || []) {
    if (ev?.event !== 'cross-referenced' || !ev.source?.issue?.pull_request) continue
    const n = ev.source.issue.number
    if (seen.has(n)) continue
    seen.add(n)
    const pr = await pull(n)
    if (pr && isEpicHead(pr, epicNumber) && pr.base?.ref === 'main') found.push(pr)
  }
  return found
}

/** { [ticket]: PRs with head work-<ticket> } for every completed sub-issue. listByHead(n) → PRs. */
export async function findTicketPrs({ subIssues = [], listByHead }) {
  const out = {}
  for (const s of (subIssues || []).filter(isCompleted)) {
    out[s.number] = (await listByHead(s.number)) || []
  }
  return out
}

/**
 * Is the epic's work on main, and through which PRs? (#4912) Injected I/O:
 *   timeline(n) → EVERY event of the epic's timeline (all pages) · pull(n) → PR
 *   listByHead(n) → PRs whose head is work-<n> (only asked when no epic PR merged)
 * Returns epicOnMain()'s { onMain, via, prs, open }. Shared by post-test-card.mjs and
 * handle-test-reply.mjs (#5052) — one copy of the reads.
 */
export async function epicMainState({ epicNumber, subIssues = [], timeline, pull, listByHead }) {
  const mainPrs = await findEpicPrs({ epicNumber, timeline, pull })
  const ticketPrs = mainPrs.some(p => p.merged_at) ? {} : await findTicketPrs({ subIssues, listByHead })
  return epicOnMain({ epicNumber, mainPrs, subIssues, ticketPrs })
}

/** Every page of a 100-per-page list: getPage(1), getPage(2), … until a short (or empty) page. */
export async function allPages(getPage) {
  const all = []
  for (let page = 1; ; page++) {
    const items = await getPage(page)
    all.push(...(items || []))
    if (!items || items.length < 100) return all
  }
}
