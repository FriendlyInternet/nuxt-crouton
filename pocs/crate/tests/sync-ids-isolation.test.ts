// The old crate is not picked up at deploy time (#5804): the app's own
// sync-wrangler-ids.mjs (first step of cf:staging / cf:deploy) must not write
// the old crate's KV or D1 id back, even when Cloudflare lists them.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const OLD_STAGING_KV = '76d7981aca854f5d96659e2441ce8e38'
const OLD_STAGING_DB = '2381e2df-be6b-4b79-bdf4-5fb34e1745dd'
const OLD_PROD_KV = '0123456789abcdef0123456789abcdef'
const OLD_PROD_DB = '11111111-2222-3333-4444-555555555555'

it('sync-wrangler-ids --dry-run resolves neither old id and leaves wrangler.jsonc unchanged', () => {
  const before = readFileSync(`${root}wrangler.jsonc`)
  const out = execFileSync('node', ['scripts/sync-wrangler-ids.mjs', '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      SYNC_KV_LIST_JSON: JSON.stringify([
        { title: 'crate-staging-KV', id: OLD_STAGING_KV },
        { title: 'crate-KV', id: OLD_PROD_KV }
      ]),
      SYNC_D1_LIST_JSON: JSON.stringify([
        { name: 'crate-staging-db', uuid: OLD_STAGING_DB },
        { name: 'crate-db', uuid: OLD_PROD_DB }
      ])
    }
  })
  for (const id of [OLD_STAGING_KV, OLD_STAGING_DB, OLD_PROD_KV, OLD_PROD_DB]) expect(out).not.toContain(id)
  expect(readFileSync(`${root}wrangler.jsonc`).equals(before)).toBe(true)
})
