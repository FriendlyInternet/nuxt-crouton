#!/usr/bin/env node
// The `ok-receipt` job in on-comment.yml (#5109): one line when an owner `ok` got no answer.
// Thin CLI over scripts/lib/ok-receipt.mjs. Advisory: any error is a warning, exit 0.
//
// Env: GH_TOKEN · OWNER_LOGIN · REPO · ISSUE_NUMBER · COMMENT_ID · COMMENT_BODY · COMMENT_AUTHOR ·
//      COMMENT_USER_TYPE · COMMENT_AT · KIND · ROUTE_REASON · RUN_URL · NEEDS_JSON (toJSON(needs))
import { execFileSync } from 'node:child_process'
import { okReceiptLine, shouldPost } from './lib/ok-receipt.mjs'

const env = process.env
try {
  const line = okReceiptLine({
    body: env.COMMENT_BODY,
    userLogin: env.COMMENT_AUTHOR,
    userType: env.COMMENT_USER_TYPE,
    owner: env.OWNER_LOGIN,
    kind: env.KIND,
    routeReason: env.ROUTE_REASON,
    needs: JSON.parse(env.NEEDS_JSON || '{}'),
    runUrl: env.RUN_URL,
  })
  if (line == null) {
    console.log(`ok-receipt: comment ${env.COMMENT_ID} — nothing to say`)
  } else {
    const path = `repos/${env.REPO}/issues/${env.ISSUE_NUMBER}/comments`
    const pages = execFileSync('gh', ['api', '--paginate', '--slurp', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const comments = JSON.parse(pages).flat()
    if (!shouldPost({ line, comments, okAt: env.COMMENT_AT })) {
      console.log(`ok-receipt: comment ${env.COMMENT_ID} — a bot already answered it`)
    } else {
      execFileSync('gh', ['api', '-X', 'POST', path, '-f', `body=${line}`], { stdio: ['ignore', 'ignore', 'inherit'] })
      console.log(`ok-receipt: answered comment ${env.COMMENT_ID} on #${env.ISSUE_NUMBER}`)
    }
  }
} catch (e) {
  console.log(`::warning::ok-receipt failed (advisory): ${e.message}`)
}
process.exit(0)
