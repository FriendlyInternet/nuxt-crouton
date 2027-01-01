// #6102 T6 — corpus check over the real apps/ and pocs/ folders: the app start report checks
// exactly the apps that have a database, and skips the rest with a reason. Adding or removing
// an app with a database means updating CHECKED — a deliberate, visible change.
// Run: node --test scripts/app-start-report-corpus.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discoverStartApps } from './app-start-report.mjs'

const CHECKED = [
  'kassa', 'kdm', 'velo',
  'alexdeforce', 'booking-demo', 'collection-pages', 'crouton-builder', 'devframe-spike', 'gallery',
  'kvr', 'notes', 'pins', 'sintlukas', 'snippets', 'status'
]
const SKIPPED = { 'canary': 'no nuxt.config.ts', 'loop-station': 'no D1 database' }

test('#6102 T6 corpus: the report checks exactly the apps with a database', () => {
  const found = discoverStartApps('.')
  const checked = found.filter(a => !a.skipped).map(a => a.app).sort()
  assert.deepEqual(checked, [...CHECKED].sort())
  const skipped = Object.fromEntries(found.filter(a => a.skipped).map(a => [a.app, a.skipped]))
  assert.deepEqual(skipped, SKIPPED)
})
