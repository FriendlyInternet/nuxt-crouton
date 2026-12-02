/**
 * CLI: before a PR preview's `wrangler deploy`, decide whether that deploy must carry a new
 * BETTER_AUTH_SECRET (#4755). See scripts/lib/pr-preview-secrets.mjs for why.
 *
 *   node scripts/pr-preview-secrets.mjs <built-wrangler.json> <out-file>
 *
 * On 'generate' it writes {"BETTER_AUTH_SECRET": "<64 hex>"} to <out-file> (mode 0600) and prints
 * ONLY that path on stdout — pass it to `wrangler deploy --secrets-file`. Otherwise stdout is empty.
 * It never prints the secret, and it always exits 0 (a usage error is the one exit 2), so it can
 * never fail a deploy: the worst case is the old behaviour, where the Ensure step adds the secret.
 *
 * cwd must be the app dir, so `wrangler` resolves the same account the deploy uses.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { writeFileSync, chmodSync } from 'node:fs'
import { decideAuthSecret } from './lib/pr-preview-secrets.mjs'

const [config, outFile] = process.argv.slice(2)
if (!config || !outFile) {
  console.error('::error::pr-preview-secrets: usage: pr-preview-secrets.mjs <built-wrangler.json> <out-file>')
  process.exit(2)
}

const res = spawnSync('npx', ['wrangler', 'secret', 'list', '--format', 'json', '--config', config], {
  cwd: process.cwd(),
  encoding: 'utf8',
})
const decision = decideAuthSecret({
  ok: !res.error && res.status === 0,
  stdout: res.stdout || '',
  stderr: `${res.stderr || ''}${res.error ? `\n${res.error.message}` : ''}`,
})

if (decision === 'generate') {
  try {
    const secret = randomBytes(32).toString('hex')
    writeFileSync(outFile, JSON.stringify({ BETTER_AUTH_SECRET: secret }) + '\n', { mode: 0o600 })
    chmodSync(outFile, 0o600)
    process.stdout.write(`${outFile}\n`)
    console.error('pr-preview-secrets: first deploy carries a new BETTER_AUTH_SECRET (#4755)')
  }
  catch (e) {
    console.error(`::warning::pr-preview-secrets: could not write ${outFile} (${e.message}) — the Ensure step will add the secret after the deploy.`)
  }
}
else if (decision === 'present') {
  console.error('pr-preview-secrets: BETTER_AUTH_SECRET already on the Worker — nothing to send.')
}
else {
  console.error('::warning::pr-preview-secrets: could not list the Worker\'s secrets — not sending one, so a live secret is never replaced.')
}
process.exit(0)
