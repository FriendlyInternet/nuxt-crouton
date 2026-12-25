/**
 * digests-config.mjs — the reader for `.github/digests.yml` (#637), shared by
 * `.claude/skills/housekeeping/schedule.mjs` (send-day gate) and `scripts/job-watch.mjs` (#5755,
 * which jobs work only on some days). Moved here from schedule.mjs so both use one parser.
 */

// Minimal parser for this 2-level shape (report → schedule/deliver/to). No YAML dep.
export function parseDigests(text) {
  const out = {}
  let cur = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').replace(/\s+$/, '')
    if (!line.trim()) continue
    const top = line.match(/^(\S[^:]*):\s*$/)
    if (top) {
      cur = top[1].trim()
      out[cur] = {}
      continue
    }
    const field = line.match(/^\s+([\w-]+):\s*(.+)$/)
    if (field && cur) {
      const [, k, vRaw] = field
      const v = vRaw.trim()
      const list = v.match(/^\[(.*)\]$/)
      out[cur][k] = list
        ? list[1].split(',').map((s) => s.trim()).filter(Boolean)
        : v
    }
  }
  return out
}
