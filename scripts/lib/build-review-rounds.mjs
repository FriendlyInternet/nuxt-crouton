#!/usr/bin/env node
// build-review-rounds.mjs — how many times in a row has the build review said no-go on this PR? (#5001)
//
// The build review holds for the owner after MAX_ROUNDS (2) no-go verdicts. A `go` resets the
// count: a no-go from before an earlier yes does not count (owner decision 8 Dec; seen on #4654
// and #4846, where no-go, go, no-go held a build that had already been approved).
//
// Rules, in comment order:
//  - only our own bots' comments count (byPipelineBot); another author's verdict is ignored
//  - only a verdict marker in the comment's leading hidden-marker block counts (hasMarker /
//    markerValue); a quoted marker further down is ignored
//  - `no-go` adds one, `go` sets the count back to zero
//  - `needs-owner` and a failed review (no verdict marker) neither count nor reset
//
// Used for PRIOR in build-review.yml and ROUND_N in work-issue-pidev.yml, so both agree.
//
//   node scripts/lib/build-review-rounds.mjs [comments.json]   → prints the count
//   (reads stdin without a file; accepts a REST comment array or `gh api --paginate --slurp` pages)
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { markerValue } from './marker.mjs'
import { byPipelineBot } from './pipeline-author.mjs'

export const VERDICT_RE = /^<!-- build-review-verdict:([a-z-]+) -->$/

/** PURE. No-go verdicts by our bots since the newest `go`. */
export function noGoRoundsSinceGo(comments = []) {
  let n = 0
  for (const c of comments) {
    if (!byPipelineBot(c)) continue
    const v = markerValue(c?.body, VERDICT_RE)
    if (v === 'go') n = 0
    else if (v === 'no-go') n += 1
  }
  return n
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  const raw = readFileSync(file || 0, 'utf8')
  const parsed = raw.trim() ? JSON.parse(raw) : []
  // --slurp wraps each page in an array; a plain call returns the comments directly.
  const comments = Array.isArray(parsed) ? parsed.flat() : []
  process.stdout.write(`${noGoRoundsSinceGo(comments)}\n`)
}
