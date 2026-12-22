/**
 * Anthropic API price table + a token→USD cost function (#1268).
 *
 * Claude Code transcripts (~/.claude/projects/**) record per-message token `usage`
 * but NO dollar figure — unlike pi sessions, which report `usage.cost.total` directly.
 * So to attribute claude-code-action (CI gate / resume / decompose) spend we COMPUTE
 * it from tokens here. pi cost stays exact (read straight from the session); only the
 * claude side is a computed estimate — keep that asymmetry in mind when reading totals.
 *
 * Rates are USD per 1M tokens, standard tier. Cache-write = 1.25×input; cache-read is a
 * per-model `cacheRead` rate (0.05× input on Opus/Sonnet 5.5+, 0.1× elsewhere).
 * Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-22.
 * EDIT THESE when prices change — this table is the single source of truth for every
 * cost-report / ledger row. Every model in .claude/pipeline-models.json must have its own
 * exact key here (see priceKeyFor) — the test suite fails otherwise (#5545).
 *
 * No deps. Pure ESM.
 */

// USD per 1M tokens. Keyed by a substring matched against the model id (longest match wins).
export const PRICES = {
  'opus-5-6':   { input: 4, output: 20, cacheRead: 0.20 },
  'opus-5-5':   { input: 4, output: 20, cacheRead: 0.20 },
  'sonnet-5-6': { input: 2, output: 10, cacheRead: 0.10 },
  'sonnet-5-5': { input: 2, output: 10, cacheRead: 0.10 },
  'sonnet-5':   { input: 2, output: 10, cacheRead: 0.20 },
  'haiku-4-5':  { input: 1, output: 5,  cacheRead: 0.10 },
  // family fallbacks for ids without their own entry
  'opus':       { input: 5, output: 25, cacheRead: 0.50 },
  'sonnet':     { input: 3, output: 15, cacheRead: 0.30 },
  'haiku':      { input: 1, output: 5,  cacheRead: 0.10 },
  // fallback by family generation if the id is unusual
  'claude-3':   { input: 3, output: 15, cacheRead: 0.30 },
}

const DEFAULT = { input: 3, output: 15, cacheRead: 0.30 } // unknown model → assume sonnet-class
const num = (v) => Number(v) || 0

/** Resolve a model id to its {input, output, cacheRead} per-Mtoken rates (longest substring match). */
export function ratesFor(model) {
  const id = String(model || '').toLowerCase()
  const hit = Object.entries(PRICES)
    .filter(([key]) => id.includes(key))
    .sort((a, b) => b[0].length - a[0].length)[0]
  return hit ? hit[1] : DEFAULT
}

/**
 * The EXACT PRICES key for a model id, or null when it only gets a fallback price.
 * Lowercases, strips a leading `claude-` and an optional trailing `-YYYYMMDD` date.
 * Used by the guard test so a newly configured pipeline model can't silently ride its
 * family's price (#5545).
 */
export function priceKeyFor(model) {
  const key = String(model || '').toLowerCase().trim().replace(/^claude-/, '').replace(/-\d{8}$/, '')
  return Object.prototype.hasOwnProperty.call(PRICES, key) ? key : null
}

/**
 * Compute USD for one message's token usage. Handles the cache tiers explicitly:
 * cache-creation is billed at 1.25× input, cache-read at the model's `cacheRead` rate.
 * @param {object} usage - a Claude `message.usage` object (input_tokens, output_tokens,
 *   cache_creation_input_tokens, cache_read_input_tokens)
 * @param {string} model
 * @returns {number} USD
 */
export function costForUsage(usage, model) {
  if (!usage) return 0
  const r = ratesFor(model)
  const perM =
    num(usage.input_tokens) * r.input +
    num(usage.output_tokens) * r.output +
    num(usage.cache_creation_input_tokens) * r.input * 1.25 +
    num(usage.cache_read_input_tokens) * r.cacheRead
  return perM / 1_000_000
}

/** Total billable tokens for a usage object (for reporting/sanity). */
export function tokensForUsage(usage) {
  if (!usage) return 0
  return (
    num(usage.input_tokens) +
    num(usage.output_tokens) +
    num(usage.cache_creation_input_tokens) +
    num(usage.cache_read_input_tokens)
  )
}
