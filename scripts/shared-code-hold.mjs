#!/usr/bin/env node
// shared-code-hold.mjs — does a sub-PR's changed-file list hold it for a human? (#2777, #5000)
//
// Pure decision; automerge-epic-subpr.yml only does the calls. Owner decision (#2754):
// a PR into an `epic/*` branch that touches `packages/` merges once it carries
// `build:approved` (the independent build review is the human stand-in). Owner decision
// 8 Dec (#5000, replacing the workflow part of #2442): `.github/workflows/**` follows the
// same rule — the owner still sees every workflow file on the epic PR into main, which
// lists them at the top. PRs into any other base (main) are not handled by this path at all.

const PKG = 'packages/'
const WF = '.github/workflows/'

/**
 * @param {{baseRef:string, labels:string[], files:string[]}} input
 * @returns {{action:'skip'|'merge'|'hold', held:string[], hasPkgs:boolean, hasWf:boolean, reason:string}}
 */
export function decideSharedCodeHold({ baseRef, labels = [], files = [] }) {
  const held = files.filter(f => f.startsWith(PKG) || f.startsWith(WF))
  const hasPkgs = held.some(f => f.startsWith(PKG))
  const hasWf = held.some(f => f.startsWith(WF))
  const out = (action, reason) => ({ action, held, hasPkgs, hasWf, reason })
  if (!String(baseRef).startsWith('epic/')) return out('skip', 'base is not an epic branch — not handled here')
  if (held.length) {
    const what = hasPkgs && hasWf ? 'packages/ and .github/workflows/' : hasWf ? '.github/workflows/' : 'packages/'
    return labels.includes('build:approved')
      ? out('merge', `${what} with build:approved — released (#2777, #5000)`)
      : out('hold', `touches ${what} without build:approved`)
  }
  return out('merge', 'no shared code touched')
}
