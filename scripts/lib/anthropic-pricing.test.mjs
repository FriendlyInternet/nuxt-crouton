import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ratesFor, costForUsage, tokensForUsage, priceKeyFor } from './anthropic-pricing.mjs'
import { VALID_TIERS, resolveModel } from '../resolve-pipeline-model.mjs'

const round = (n) => Math.round(n * 1e6) / 1e6

test('model id resolves to the right rates (longest substring wins)', () => {
  assert.deepEqual(ratesFor('claude-sonnet-5'), { input: 2, output: 10, cacheRead: 0.2 })
  assert.deepEqual(ratesFor('claude-opus-4-8'), { input: 5, output: 25, cacheRead: 0.5 })
  assert.deepEqual(ratesFor('claude-haiku-4-5-20251001'), { input: 1, output: 5, cacheRead: 0.1 })
})

test('unknown model falls back to sonnet-class rates', () => {
  assert.deepEqual(ratesFor('some-future-model'), { input: 3, output: 15, cacheRead: 0.3 })
  assert.deepEqual(ratesFor(null), { input: 3, output: 15, cacheRead: 0.3 })
})

test('input + output priced per Mtoken', () => {
  // 1M input + 1M output on sonnet-5 = 2 + 10 = $12
  assert.equal(costForUsage({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-sonnet-5'), 12)
})

test('cache tiers on the sonnet family fallback: creation = 1.25x input, read = 0.30', () => {
  // 1M cache-write @ sonnet = 1.25 * 3 = $3.75
  assert.equal(costForUsage({ cache_creation_input_tokens: 1e6 }, 'sonnet'), 3.75)
  // 1M cache-read @ sonnet = $0.30
  assert.equal(Math.round(costForUsage({ cache_read_input_tokens: 1e6 }, 'sonnet') * 100) / 100, 0.3)
})

test('opus-4-8 falls back to opus family 5/25', () => {
  assert.equal(costForUsage({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-opus-4-8'), 30)
})

// T1 (#5545)
test('claude-opus-5-5: 1M cache read $0.20, 1M in + 1M out $24, 1M cache write $5', () => {
  assert.equal(round(costForUsage({ cache_read_input_tokens: 1e6 }, 'claude-opus-5-5')), 0.2)
  assert.equal(costForUsage({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-opus-5-5'), 24)
  assert.equal(costForUsage({ cache_creation_input_tokens: 1e6 }, 'claude-opus-5-5'), 5)
})

// T2 (#5545)
test('family fallbacks and specific keys resolve to the published rates', () => {
  assert.deepEqual(ratesFor('claude-opus-5'), { input: 5, output: 25, cacheRead: 0.5 })
  assert.deepEqual(ratesFor('claude-opus-4-8'), { input: 5, output: 25, cacheRead: 0.5 })
  assert.deepEqual(ratesFor('claude-sonnet-5-5'), { input: 2, output: 10, cacheRead: 0.1 })
  assert.deepEqual(ratesFor('claude-sonnet-4-6'), { input: 3, output: 15, cacheRead: 0.3 })
})

// T3 (#5545)
test('unknown and null model price cache read at $0.30, never NaN', () => {
  assert.equal(round(costForUsage({ cache_read_input_tokens: 1e6 }, 'some-future-model')), 0.3)
  assert.equal(round(costForUsage({ cache_read_input_tokens: 1e6 }, null)), 0.3)
  assert.deepEqual(ratesFor(null), { input: 3, output: 15, cacheRead: 0.3 })
})

// T4 (#5545) — guard: every configured pipeline model has its own exact price entry
test('every pipeline-models.json tier has an exact price key', () => {
  const config = JSON.parse(readFileSync(new URL('../../.claude/pipeline-models.json', import.meta.url), 'utf8'))
  for (const tier of VALID_TIERS) {
    const model = resolveModel(config, tier)
    assert.notEqual(priceKeyFor(model), null, `tier '${tier}' model '${model}' has no own entry in PRICES`)
  }
})

test('priceKeyFor: exact keys only, date suffix stripped', () => {
  assert.equal(priceKeyFor('claude-opus-9'), null)
  assert.equal(priceKeyFor('claude-sonnet-5-7'), null)
  assert.equal(priceKeyFor('claude-haiku-4-5-20251001'), 'haiku-4-5')
  assert.equal(priceKeyFor('claude-opus-5-5'), 'opus-5-5')
  assert.equal(priceKeyFor(null), null)
})

test('empty/missing usage is $0 and 0 tokens', () => {
  assert.equal(costForUsage(null, 'sonnet'), 0)
  assert.equal(costForUsage({}, 'sonnet'), 0)
  assert.equal(tokensForUsage(null), 0)
})

test('tokensForUsage sums all four tiers', () => {
  assert.equal(
    tokensForUsage({ input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 }),
    100
  )
})
