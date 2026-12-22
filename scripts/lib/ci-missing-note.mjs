// ci-missing-note.mjs — the "CI Gate never reported" note, posted only when CI truly never ran (#5506).
// CI Gate `needs:` every other ci.yml job, so its check-run appears only at the end of CI.
// "No CI Gate check-run" while a CI run is queued/in progress is normal, not a dropped event (#1698).
import { requiredCheckState, settleGateState } from './required-check-state.mjs'

export const CI_MISSING_MARKER = '<!-- automerge-ci-missing -->'

/** The one-time note body (moved verbatim from automerge-epic-subpr.yml). */
export function ciMissingNoteBody(checkName, sha) {
  return `${CI_MISSING_MARKER}\n<!-- pipeline-note -->\n⏸️ **Not auto-merged — \`${checkName}\` never reported.**\n\n`
    + `No \`${checkName}\` check-run exists for \`${sha.slice(0, 8)}\`, so typecheck and tests have not run on this code. That is *not* the same as passing — auto-merge treated absence as success once before and a build break reached \`main\` (#1668), which is why this gate exists (#1698).\n\n`
    + `**Fix:** GitHub intermittently drops \`pull_request\` events. Push any commit (an empty one works: \`git commit --allow-empty\`) to fire a \`synchronize\` event — checks then run normally and this merges itself.\n\n`
    + '<sub>🤖 agent pipeline (CI) · auto-merge presence gate (#1698)</sub>'
}

/**
 * Called only when the required check is 'missing'. → 'pending' | 'missing'.
 * 'pending' when a CI run for `sha` is unfinished, when CI Gate appeared on a re-read, or when a
 * read failed (warned through `core`, so the next sweep asks again). Otherwise posts the note once
 * and returns 'missing'.
 */
export async function settleMissingGate({ github, core, owner, repo, pull_number, sha, checkName }) {
  let runs
  try {
    const res = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: 'ci.yml', head_sha: sha, per_page: 100 })
    runs = res?.data?.workflow_runs || []
  } catch (e) {
    core.warning(`#${pull_number}: CI runs for ${sha.slice(0, 8)}: ${e.message}`)
    return 'pending'
  }
  if (settleGateState('missing', runs, 'CI') === 'pending') return 'pending'
  if (runs.length) {
    // Every CI run finished: CI Gate may have reported between the two reads.
    try {
      const reread = await github.paginate(github.rest.checks.listForRef, { owner, repo, ref: sha, per_page: 100 })
      if (requiredCheckState(reread, checkName) !== 'missing') return 'pending'
    } catch (e) {
      core.warning(`#${pull_number}: re-read checks for ${sha.slice(0, 8)}: ${e.message}`)
      return 'pending'
    }
  }
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pull_number, per_page: 100 })
  if (!comments.some(c => (c.body || '').includes(CI_MISSING_MARKER))) {
    await github.rest.issues.createComment({ owner, repo, issue_number: pull_number, body: ciMissingNoteBody(checkName, sha) })
  }
  return 'missing'
}
