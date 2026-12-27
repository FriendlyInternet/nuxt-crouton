/**
 * CLI: before a PR preview's `wrangler deploy`, decide whether that deploy must carry a new
 * BETTER_AUTH_SECRET (#4755). See scripts/lib/pr-preview-secrets.mjs for why.
 *
 *   node scripts/pr-preview-secrets.mjs <built-wrangler.json> <out-file>
 *
 * On 'generate' it writes {"BETTER_AUTH_SECRET": "<64 hex>"} to <out-file> (mode 0600) — plus
 * COLLAB_TOKEN_SECRET when $RUNNER_TEMP/collab-token-secret exists and is non-empty (written by the
 * collab Worker step earlier in the same job), so a collab preview's first version already has its
 * co-editing key (#5868) — and prints ONLY that path on stdout — pass it to
 * `wrangler deploy --secrets-file`. Otherwise stdout is empty. The later "Set COLLAB_TOKEN_SECRET"
 * step still covers staging, production and existing previews.
 * It never prints either secret, and it always exits 0 (a usage error is the one exit 2), so it can
 * never fail a deploy: the worst case is the old behaviour, where the Ensure step adds the secret.
 *
 * cwd must be the app dir, so `wrangler` resolves the same account the deploy uses.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { writeFileSync, chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
    const secrets = { BETTER_AUTH_SECRET: randomBytes(32).toString('hex') }
    if (process.env.RUNNER_TEMP) {
      try {
        const collab = readFileSync(join(process.env.RUNNER_TEMP, 'collab-token-secret'), 'utf8').trim()
        if (collab) secrets.COLLAB_TOKEN_SECRET = collab
      }
      catch (e) {
        // ENOENT = not a collab app; anything else is worth a warning, never a failure
        if (e.code !== 'ENOENT') console.error(`::warning::pr-preview-secrets: could not read the collab key (${e.message}) — the later step will set it.`)
      }
    }
    writeFileSync(outFile, JSON.stringify(secrets) + '\n', { mode: 0o600 })
    chmodSync(outFile, 0o600)
    process.stdout.write(`${outFile}\n`)
    console.error(secrets.COLLAB_TOKEN_SECRET
      ? 'pr-preview-secrets: first deploy carries a new BETTER_AUTH_SECRET and COLLAB_TOKEN_SECRET (#4755, #5868)'
      : 'pr-preview-secrets: first deploy carries a new BETTER_AUTH_SECRET (#4755)')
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
