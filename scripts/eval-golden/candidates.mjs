#!/usr/bin/env node
// candidates.mjs — what the Model test set (eval-golden.yml) can measure (#5791, epic #5732).
//
// A candidate is one row of candidates.json: an id, a pi provider, and EITHER a pipeline tier
// (resolved through .claude/pipeline-models.json, so no model name lives here for tiers) OR a
// model id named directly (a model the pipeline does not use yet, e.g. claude-haiku-5-5).
//
// Pure core + thin CLI, dependency-free (node built-ins only), like dispatch.mjs.
//
//   node scripts/eval-golden/candidates.mjs build      → provider=claude-bridge / model=… / tier=build / key=CLAUDE_CODE_OAUTH_TOKEN
//   node scripts/eval-golden/candidates.mjs haiku-5-5  → provider=claude-bridge / model=claude-haiku-5-5 / tier= / key=CLAUDE_CODE_OAUTH_TOKEN
//   node scripts/eval-golden/candidates.mjs mistral-5-flash → provider=mistral / model=mistral-5-flash / tier= / key=MISTRAL_API_KEY
//
// `key` is the NAME of the one repository secret the provider needs (PROVIDER_KEYS). The workflow
// passes only that secret to the model's job (eval-golden-work.yml, #5838).
//
// The output lines are `key=value`, so the workflow tees them straight into $GITHUB_OUTPUT.
// Any error exits 1 with the message on stderr and nothing on stdout.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolveModel, VALID_TIERS } from '../resolve-pipeline-model.mjs'

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''

/** Provider to the name of the one repository secret it needs. A provider not listed is refused (#5838). */
export const PROVIDER_KEYS = Object.freeze({ 'claude-bridge': 'CLAUDE_CODE_OAUTH_TOKEN', mistral: 'MISTRAL_API_KEY' })

/** Throws when one candidate's id or provider is missing. */
function checkIdentity(c) {
  if (!c || typeof c !== 'object') throw new Error('every candidate must be an object')
  if (!nonEmpty(c.id)) throw new Error('every candidate needs an id')
  if (!nonEmpty(c.provider)) throw new Error(`candidate ${JSON.stringify(c.id)} has no provider`)
}

/** Throws when the candidate's provider has no key in PROVIDER_KEYS. */
function checkProvider(c) {
  const p = c.provider.trim()
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_KEYS, p)) {
    throw new Error(`candidate ${JSON.stringify(c.id)} has provider ${JSON.stringify(p)}, which has no key in PROVIDER_KEYS`)
  }
}

/** Throws unless the candidate names exactly one of a non-empty model or a known tier. */
function checkTarget(c) {
  const hasModel = has(c, 'model')
  if (hasModel === has(c, 'tier')) throw new Error(`candidate ${JSON.stringify(c.id)} must name exactly one of model or tier`)
  if (hasModel) {
    if (!nonEmpty(c.model)) throw new Error(`candidate ${JSON.stringify(c.id)} has an empty model`)
    return
  }
  if (!VALID_TIERS.includes(c.tier)) {
    throw new Error(`candidate ${JSON.stringify(c.id)} has tier ${JSON.stringify(c.tier)}; must be one of ${VALID_TIERS.join('|')}`)
  }
}

/** Throws when the candidate list itself is malformed. Returns the list. */
export function validateCandidates(list) {
  if (!Array.isArray(list)) throw new Error('candidates must be an array')
  const seen = new Set()
  for (const c of list) {
    checkIdentity(c)
    checkProvider(c)
    if (seen.has(c.id)) throw new Error(`duplicate candidate id ${JSON.stringify(c.id)}`)
    seen.add(c.id)
    checkTarget(c)
  }
  return list
}

/** PURE. `{ id, provider, model, tier, key }` for one candidate id. Throws on anything unusable. */
export function resolveCandidate(list, pipelineModels, id) {
  validateCandidates(list)
  const c = list.find((x) => x.id === id)
  if (!c) throw new Error(`unknown candidate ${JSON.stringify(id)} — known: ${list.map((x) => x.id).join(', ')}`)
  const provider = c.provider.trim()
  const key = PROVIDER_KEYS[provider]
  if (has(c, 'tier')) {
    return { id: c.id, provider, model: resolveModel(pipelineModels, c.tier), tier: c.tier, key }
  }
  return { id: c.id, provider, model: c.model.trim(), tier: null, key }
}

/** The parsed candidates.json next to this file. */
export function loadCandidates() {
  return JSON.parse(readFileSync(new URL('./candidates.json', import.meta.url), 'utf8'))
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const CONFIG_PATH = '.claude/pipeline-models.json'

export function main(argv) {
  const r = resolveCandidate(loadCandidates(), JSON.parse(readFileSync(CONFIG_PATH, 'utf8')), argv[0])
  return [`provider=${r.provider}`, `model=${r.model}`, `tier=${r.tier ?? ''}`, `key=${r.key}`].join('\n') + '\n'
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let out
  try {
    out = main(process.argv.slice(2))
  } catch (e) {
    console.error(`candidates.mjs: ${e.message}`)
    process.exit(1)
  }
  process.stdout.write(out)
}
