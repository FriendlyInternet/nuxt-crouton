// The `Blocked-by:` parser, shared by wave-gate.mjs and can-start.mjs. It lives in its own file so
// those two can import it without importing each other (wave-gate imports canStart; #5203).

/**
 * `Blocked-by: #454` / `Blocked-by: #275, #276` → [454] / [275, 276] (#4662).
 *
 * Only a line that STARTS with `Blocked-by:` (optionally after a `- * +` bullet) counts, and
 * only its leading run of `#N` references. Every such line is read. Lines inside a code fence
 * or inside a `## Steps` section (up to the next `#`/`##` heading; `###` stays inside) are
 * ignored — a step list describing an order is not a wait.
 */
export function parseBlockers(body) {
  const out = []
  let inFence = false
  let inSteps = false
  for (const line of String(body || '').split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const h = line.match(/^(#{1,2})\s+(.*)$/)
    if (h) { inSteps = h[1].length === 2 && /^steps\b/i.test(h[2].trim()); continue }
    if (inSteps) continue
    const m = line.match(/^\s*(?:[-*+]\s+)?blocked-by\s*:\s*((?:#\d+[\s,]*)+)/i)
    if (m) out.push(...(m[1].match(/\d+/g) || []).map(Number))
  }
  return [...new Set(out)]
}
