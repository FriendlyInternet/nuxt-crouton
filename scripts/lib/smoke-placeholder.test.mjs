import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isCloudflarePlaceholder, placeholderBudgetMs, placeholderRetryDecision } from './smoke-placeholder.mjs'

const CF_HTML = '<!DOCTYPE html> <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]--> <title>Not found</title>'

// covers: T2
test('an app\'s own 404 and a 401 are not placeholders; Cloudflare\'s 404 page is', () => {
  assert.equal(isCloudflarePlaceholder({ status: 404, text: CF_HTML }), true)
  assert.equal(isCloudflarePlaceholder({ status: 404, text: '{"statusMessage":"Not Found"}' }), false)
  assert.equal(isCloudflarePlaceholder({ status: 404, text: '<!DOCTYPE html><html lang="en"><body>Page not found</body></html>' }), false)
  assert.equal(isCloudflarePlaceholder({ status: 401, text: CF_HTML }), false)
  assert.equal(isCloudflarePlaceholder({ status: 404, text: undefined }), false)
  const base = { attempt: 1, maxAttempts: 4, waitedMs: 0, nextDelayMs: 10, budgetMs: 60000 }
  assert.equal(placeholderRetryDecision({ ...base, placeholder: false }), 'done')
  assert.equal(placeholderRetryDecision({ ...base, placeholder: true }), 'retry')
})

// covers: T4
test('a 500 is never a placeholder, even with the placeholder body', () => {
  assert.equal(isCloudflarePlaceholder({ status: 500, text: CF_HTML }), false)
})

// covers: T6
test('placeholderBudgetMs reads SMOKE_PLACEHOLDER_BUDGET_MS, garbage → 60000', () => {
  assert.equal(placeholderBudgetMs({}), 60000)
  assert.equal(placeholderBudgetMs({ SMOKE_PLACEHOLDER_BUDGET_MS: '25' }), 25)
  assert.equal(placeholderBudgetMs({ SMOKE_PLACEHOLDER_BUDGET_MS: 'abc' }), 60000)
  assert.equal(placeholderBudgetMs({ SMOKE_PLACEHOLDER_BUDGET_MS: '-5' }), 60000)
})

// covers: T6
test('placeholderRetryDecision stops at the budget and at the last attempt', () => {
  const base = { placeholder: true, maxAttempts: 4, nextDelayMs: 10, budgetMs: 25 }
  assert.equal(placeholderRetryDecision({ ...base, attempt: 1, waitedMs: 0 }), 'retry')
  assert.equal(placeholderRetryDecision({ ...base, attempt: 2, waitedMs: 10 }), 'retry')
  assert.equal(placeholderRetryDecision({ ...base, attempt: 3, waitedMs: 20 }), 'done')
  assert.equal(placeholderRetryDecision({ ...base, budgetMs: 60000, attempt: 4, waitedMs: 0 }), 'done')
})
