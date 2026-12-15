/**
 * Token counting for the Loop Station inventory (WS1, #927).
 *
 * Prefers Anthropic's `count_tokens` endpoint — it's FREE (doesn't consume
 * output tokens) and deterministic (same text → same count). When no
 * `ANTHROPIC_API_KEY` is present (local runs, forks) it falls back to a
 * deterministic lexical heuristic so the gather runs anywhere, offline.
 *
 * The record always carries which counter was used (`tokenizer:
 * 'anthropic' | 'heuristic'`) so a trend isn't silently compared across two
 * different rulers — the WS3 view / WS4 reporter can flag a tokenizer switch.
 * When the heuristic is used, `fallbackReason` says why (#5237); gather.mjs
 * writes it into the record as `tokenizerNote`.
 *
 * No deps. Pure ESM.
 */

const ENDPOINT = 'https://api.anthropic.com/v1/messages/count_tokens'
const ANTHROPIC_VERSION = '2023-06-01'
// count_tokens needs a model. The name is pinned on purpose, and it is the same
// name scripts/provider-key-canary.mjs sends — so the daily key canary proves
// the name is still live (the old default, retired upstream, 404'd silently into
// the heuristic, #5246). If the canary's model changes, change this one too.
// Not read from .claude/pipeline-models.json: those names are for Claude Code on
// the subscription token, and a pipeline model change would silently change the
// counts under the same `anthropic` label. Override: LOOP_STATION_COUNT_MODEL.
export const DEFAULT_COUNT_MODEL = 'claude-haiku-4-5-20251001'

/**
 * Deterministic lexical token estimate — a stand-in when the API is unavailable.
 * Counts word runs + standalone punctuation, then scales by a sub-word factor
 * (~1.33) that roughly matches BPE granularity on prose/markdown. Crude but
 * STABLE: identical input always yields the identical number, so a trend built
 * from heuristic points is still internally comparable.
 */
export function heuristicTokens(text) {
  if (!text) return 0
  const units = text.match(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/g) || []
  return Math.round(units.length * 1.33)
}

/** Cut a probe error to a safe, short reason: no key material, at most 200 characters. */
export function redactReason(text, apiKey) {
  let out = String(text ?? '')
  if (apiKey) out = out.split(apiKey).join('[redacted]')
  out = out.replace(/sk-ant-[\w-]+/g, '[redacted]')
  return out.length > 200 ? out.slice(0, 200) : out
}

async function apiCountTokens(text, apiKey, model, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model,
      // A single user message of the raw text — we're measuring the artifact's
      // own token weight, not a full prompt envelope.
      messages: [{ role: 'user', content: text || ' ' }]
    })
  })
  if (!res.ok) {
    // Prefer the API's own error.message (e.g. "Your credit balance is too low…"),
    // else the raw body — the reason reaches the record as `tokenizerNote` (#5237).
    const raw = await res.text()
    let msg = raw
    try {
      const j = JSON.parse(raw)
      if (j && j.error && typeof j.error.message === 'string') msg = j.error.message
    } catch {}
    throw new Error(`count_tokens ${res.status}: ${msg}`)
  }
  const json = await res.json()
  if (typeof json.input_tokens !== 'number') {
    throw new Error(`count_tokens: unexpected response ${JSON.stringify(json)}`)
  }
  return json.input_tokens
}

/**
 * Build a counter bound to one tokenizer for the whole run. Probes the API once
 * (a tiny call) and, if it works, uses it for every artifact; otherwise every
 * artifact is counted heuristically. Returns `{ tokenizer, model, count, fallbackReason }`
 * where `count(text) -> Promise<number>`, `model` is the model sent to count_tokens
 * (`null` on the heuristic — no model counted, #5246) and `fallbackReason` says why
 * the real counter was not used (`null` when it was) — redacted, at most 200
 * characters (#5237).
 *
 * `env` lets a caller (or a test) pass its own environment, so the result never
 * depends on whether the machine has a key exported.
 */
export async function makeCounter({
  env = process.env,
  apiKey = env.ANTHROPIC_API_KEY,
  force,
  fetch: fetchImpl = globalThis.fetch
} = {}) {
  const heuristic = (fallbackReason) => ({
    tokenizer: 'heuristic',
    model: null,
    count: async (t) => heuristicTokens(t),
    fallbackReason
  })
  const model = env.LOOP_STATION_COUNT_MODEL || DEFAULT_COUNT_MODEL
  if (force === 'heuristic') return heuristic('LOOP_STATION_FORCE_HEURISTIC set')
  if (!apiKey) return heuristic('no ANTHROPIC_API_KEY')
  // Probe: if the key/endpoint is healthy, commit to the API for the run; if the
  // probe fails (bad key, no credit, egress blocked) fall back rather than abort the
  // gather — and keep the reason so the report can say why.
  try {
    await apiCountTokens('probe', apiKey, model, fetchImpl)
  } catch (err) {
    const reason = redactReason(err?.message || String(err), apiKey)
    env.LOOP_STATION_DEBUG && console.error(`[loop-station] count_tokens probe failed, using heuristic: ${reason}`)
    return heuristic(reason)
  }
  return {
    tokenizer: 'anthropic',
    model,
    count: async (t) => apiCountTokens(t, apiKey, model, fetchImpl),
    fallbackReason: null
  }
}
