// answer-action.mjs — what the owner's first answer to a builder's question does (#5038).
//
// Every builder question carries a `worker-question` reply record (worker-question.mjs), so the
// owner's first answer reaches on-comment.yml's revise step with `starts=answer-worker`. On #2604
// the question had `Needs: action` and no PR yet: the plain `ok` started nothing, and the resume
// still posted "✅ Resumed … still iterating". `answerAction` picks the one thing that answer does;
// `resumeNote` says whether a fallback resume did anything at all (the block staying on is not it).
//
// Node core only, PURE.

/**
 * PURE. What the owner's answer to a builder's question starts, or null when the route did not
 * start `answer-worker` (today's shouldRevise path).
 * - `none`    — an `ok` on an approval hold with its PR open: the merge step takes it
 * - `revise`  — the PR is open: re-run the worker on it with the reply (any hold kind)
 * - `restart` — no PR yet and an approval: start the build again (re-add `work-this`)
 * - `replan`  — no PR yet and any other words: re-run the planner with the reply
 * @param {{starts?: string, needs?: string, prOpen?: boolean, isApproval?: boolean}} input
 * @returns {'none'|'revise'|'restart'|'replan'|null}
 */
export function answerAction({ starts, needs = 'answer', prOpen, isApproval } = {}) {
  if (starts !== 'answer-worker') return null
  if (needs === 'approval' && prOpen && isApproval) return 'none'
  if (prOpen) return 'revise'
  if (isApproval) return 'restart'
  return 'replan'
}

/**
 * PURE. Did a fallback resume do anything the owner can see? `stillBlocked` is not an input on
 * purpose: a block that simply stays on is not progress (#5038, the "still iterating" note).
 * @param {{subIssues?: boolean, mergedPR?: boolean, closed?: boolean, newComment?: boolean, started?: boolean}} input
 * @returns {'ok'|'nothing'}
 */
export function resumeNote({ subIssues, mergedPR, closed, newComment, started } = {}) {
  return subIssues || mergedPR || closed || newComment || started ? 'ok' : 'nothing'
}
