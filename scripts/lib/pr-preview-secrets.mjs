/**
 * Decide whether a PR preview's FIRST `wrangler deploy` must carry a new BETTER_AUTH_SECRET (#4755).
 *
 * A per-PR preview is a brand-new Worker. When the secret was only `wrangler secret put` AFTER the
 * first deploy, the secret-less version 1 kept serving some requests for a while: get-session
 * answered 500 ("BETTER_AUTH_SECRET is required") and `requireCan` answered a misleading 403 (the
 * `can()` throw is swallowed as false). Sending the secret with the first deploy (`--secrets-file`)
 * means no version without it ever exists.
 *
 * @param {{ ok: boolean, stdout?: string, stderr?: string }} list  result of `wrangler secret list --format json`
 * @returns {'present' | 'generate' | 'skip'}
 */
export function decideAuthSecret({ ok, stdout = '', stderr = '' }) {
  if (ok) {
    let names = []
    try {
      const parsed = JSON.parse(stdout || '[]')
      if (Array.isArray(parsed)) names = parsed.map(s => s && s.name)
    }
    catch {
      // Unreadable list: never risk replacing a live secret.
      return 'skip'
    }
    return names.includes('BETTER_AUTH_SECRET') ? 'present' : 'generate'
  }
  // The Worker does not exist yet — the first preview deploy.
  if (/10007|does not exist|not found/i.test(`${stdout}\n${stderr}`)) return 'generate'
  // Auth, network, anything else: can't tell — leave it to the Ensure step's own rules.
  return 'skip'
}
