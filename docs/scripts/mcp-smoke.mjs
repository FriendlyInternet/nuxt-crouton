// Smoke test for the docs MCP tools. Usage: node scripts/mcp-smoke.mjs [baseUrl]
const base = process.argv[2] || 'http://localhost:3002'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
let id = 0
async function call(name, args = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
  })
  const raw = await res.text()
  const line = raw.startsWith('{') ? raw : raw.split('\n').find(l => l.startsWith('data:'))?.slice(5)
  const result = JSON.parse(line).result
  return { isError: !!result?.isError, text: (result?.content || []).map(c => c.text).join('\n') }
}
async function readResource(uri) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'resources/read', params: { uri } })
  })
  const raw = await res.text()
  const line = raw.startsWith('{') ? raw : raw.split('\n').find(l => l.startsWith('data:'))?.slice(5)
  return (JSON.parse(line).result?.contents || []).map(c => c.text).join('\n')
}
// CI plan-checks runs this with nothing listening: boot the docs dev server ourselves for a local base URL.
async function reachable() {
  // While `nuxt dev` boots it answers every route with 503 "Starting Nuxt..." — only 2xx means ready.
  try { return (await fetch(`${base}/llms-full.txt`)).ok } catch { return false }
}
let devServer
const { hostname, port } = new URL(base)
if (!(await reachable()) && ['localhost', '127.0.0.1'].includes(hostname)) {
  devServer = spawn('npx', ['nuxt', 'dev', '--port', port || '3002'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore'
  })
  for (let i = 0; i < 90 && !(await reachable()); i++) await new Promise(r => setTimeout(r, 2000))
}
let failed = 0
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` — ${detail.slice(0, 200)}`}`)
  if (!ok) failed++
}
const run = async (label, fn) => { try { await fn() } catch (e) { check(label, false, String(e)) } }

await run('list_sections', async () => {
  const r = await call('list_sections')
  check('list_sections', !r.isError && r.text.includes('## getting-started'), r.text)
})
await run('search_docs', async () => {
  const r = await call('search_docs', { query: 'collection' })
  check('search_docs', !r.isError && r.text.startsWith('Found ') && /\*\*Path:\*\* \//.test(r.text), r.text)
})
await run('get_page', async () => {
  const r = await call('get_page', { path: '/getting-started/installation' })
  check('get_page', !r.isError && r.text.includes('Nuxt 4') && !r.text.includes('Page not found') && !r.text.includes('Content not available')
    && r.text.includes('npx -y @fyit/crouton-cli init my-app') && !r.text.includes('cd apps/'), r.text)
})
// #5458: get_page matches the exact path, so a section path returns the section's own page.
const isFundamentals = r => !r.isError && r.text.startsWith('# Fundamentals') && r.text.includes('**Path:** /fundamentals\n')
// covers: T1 (#5458)
await run('get_page /fundamentals', async () => {
  const r = await call('get_page', { path: '/fundamentals' })
  check('get_page /fundamentals is the overview', isFundamentals(r), r.text)
})
// covers: T2 (#5458)
await run('get_page every listed page', async () => {
  const list = await call('list_sections')
  const paths = list.text.split('\n').map(l => l.match(/^\s*- \*\*.+?\*\* \((\/[^)]*)\)/)?.[1]).filter(Boolean)
  check('list_sections lists pages', paths.length > 0, list.text)
  for (const p of paths) {
    const r = await call('get_page', { path: p })
    check(`get_page ${p} is itself`, !r.isError && r.text.includes(`**Path:** ${p}\n`), r.text)
  }
})
// covers: T3 (#5458)
for (const p of ['/fundamentals/', 'fundamentals']) {
  await run(`get_page ${p}`, async () => {
    const r = await call('get_page', { path: p })
    check(`get_page ${p} is the overview`, isFundamentals(r), r.text)
  })
}
await run('get_page /fundamentals/nope', async () => {
  const r = await call('get_page', { path: '/fundamentals/nope' })
  check('get_page /fundamentals/nope is not found', r.text.includes('Page not found'), r.text)
})
// covers: T4 (#5458)
await run('get_page /fundamentals/coll', async () => {
  const r = await call('get_page', { path: '/fundamentals/coll' })
  check('get_page /fundamentals/coll is not found', r.text.includes('Page not found') && !r.text.includes('**Path:** /fundamentals/collections'), r.text)
})
// The resource is read from the Getting started pages (#3168), so it names what those pages
// name (crouton init, crouton config) and none of the old copy's inventions.
await run('crouton://getting-started', async () => {
  const t = await readResource('crouton://getting-started')
  const ok = t.includes('crouton init') && t.includes('crouton config') && t.includes('/getting-started/first-collection')
    && !t.includes('pnpm add nuxt-crouton') && !t.includes('products.yaml')
  check('crouton://getting-started serves the pages', ok, t)
})
// #4311: code blocks keep their whitespace (no trimmed Shiki tokens) and no Shiki CSS leaks in.
// The string below only appears inside the crouton.config.js fence on that page.
await run('get_page code blocks', async () => {
  const r = await call('get_page', { path: '/getting-started/first-collection' })
  const ok = !r.isError && r.text.includes('export default {\n  collections: [')
    && !r.text.includes('npxcroutonconfig') && !r.text.includes('pre.shiki')
    && r.text.includes('/admin/test1/crouton/shopProducts') && !r.text.includes('development version')
  check('get_page code blocks keep whitespace, no Shiki CSS', ok, r.text)
})
// Section 2 (Fundamentals) of #3168: the assistant serves the rewritten pages and none of the
// four deleted ones (forms-modals, querying, caching, packages).
await run('get_page fundamentals', async () => {
  const r = await call('get_page', { path: '/fundamentals/data-operations' })
  check('get_page /fundamentals/data-operations', !r.isError && r.text.includes('useCollectionQuery') && !r.text.includes('Page not found'), r.text)
})
for (const gone of ['/fundamentals/forms-modals', '/fundamentals/querying', '/fundamentals/caching', '/fundamentals/packages']) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T5 — section 3 (Generation) of #3168 / #5131: one CLI page replaces cli-reference and
// cli-commands, and crouton://cli-commands is served from it (sqlite only, no hand-written copy).
await run('get_page working-with-the-cli', async () => {
  const r = await call('get_page', { path: '/generation/working-with-the-cli' })
  check('get_page /generation/working-with-the-cli', !r.isError && r.text.includes('--only') && !r.text.includes('Page not found'), r.text)
})
// Built from parts so the repo-wide dead-link grep (T1) finds no literal link to the deleted pages.
for (const gone of ['cli-reference', 'cli-commands'].map(p => `/generation/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
await run('crouton://cli-commands', async () => {
  const t = await readResource('crouton://cli-commands')
  check('crouton://cli-commands serves the CLI pages, no pg', t.includes('/generation/working-with-the-cli') && !/\bpg\b/.test(t), t)
})
// covers: T5 — section 4 (Patterns) of #3168 / #5155: one Forms and lists page replaces forms, tables
// and list-layouts, and drizzle is folded into relations.
await run('get_page patterns/forms', async () => {
  const r = await call('get_page', { path: '/patterns/forms' })
  check('get_page /patterns/forms', !r.isError && r.text.includes('gridSize') && r.text.includes('Forms and lists') && !r.text.includes('Page not found'), r.text)
})
// covers: T5 — built from parts so the repo-wide dead-link grep (T2) finds no literal link to the deleted pages.
for (const gone of ['tables', 'list-layouts', 'drizzle'].map(p => `/patterns/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T2 — section 5 (Customization) of #3168 / #5208: one Custom components and columns page
// replaces custom-columns and layouts.
await run('get_page customization/custom-components', async () => {
  const r = await call('get_page', { path: '/customization/custom-components' })
  check('get_page /customization/custom-components', !r.isError && r.text.includes('Custom components and columns') && r.text.includes('-cell') && !r.text.includes('Page not found'), r.text)
})
// Built from parts so the repo-wide dead-link grep (T3) finds no literal link to the deleted pages.
for (const gone of ['custom-columns', 'layouts'].map(p => `/customization/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T3 — section 6 (Features, part 1) of #3168 / #5219: the rewritten assets and i18n pages
// are served. "empty stub" only appears on the new assets page; the old ones taught names that
// don't exist (useCroutonAssets, the removed seed-translations command).
await run('get_page features/assets', async () => {
  const r = await call('get_page', { path: '/features/assets' })
  check('get_page /features/assets', !r.isError && r.text.includes('empty stub') && !r.text.includes('useCroutonAssets') && !r.text.includes('Page not found'), r.text)
})
// covers: T3 — section 6 (Features, part 3) of #3168 / #5254: the rewritten bookings page is
// served. It names the real locations route; the old page sent readers to a dashboard route that
// no package ships.
await run('get_page features/bookings', async () => {
  const r = await call('get_page', { path: '/features/bookings' })
  const ok = !r.isError && r.text.includes('/bookings/locations')
    && !r.text.includes('/dashboard/[team]/settings/email-templates') && !r.text.includes('Page not found')
  check('get_page /features/bookings', ok, r.text)
})
// covers: T3 — section 6 (Features, part 4) of #3168 / #5277: the rewritten ai page is served. It
// names a route the package ships; the old page taught a system-prompt prop that never reaches the server.
await run('get_page features/ai', async () => {
  const r = await call('get_page', { path: '/features/ai' })
  const ok = !r.isError && r.text.includes('generate-seo')
    && !r.text.includes('system-prompt') && !r.text.includes('Page not found')
  check('get_page /features/ai', ok, r.text)
})
// covers: T4 — section 6 (Features, part 2) of #3168 / #5234: the rewritten collaboration page is
// served. The real build-time env var is named; the stale app-side Durable Object binding is not.
await run('get_page features/collaboration', async () => {
  const r = await call('get_page', { path: '/features/collaboration' })
  const ok = !r.isError && r.text.includes('NUXT_PUBLIC_COLLAB_WORKER_URL')
    && !r.text.includes('COLLAB_ROOMS') && !r.text.includes('Page not found')
  check('get_page /features/collaboration', ok, r.text)
})
await run('get_page features/internationalization', async () => {
  const r = await call('get_page', { path: '/features/internationalization' })
  const ok = !r.isError && r.text.includes('"meta": { "required": true, "translatable": true }')
    && !r.text.includes('seed-translations') && !r.text.includes('Page not found')
  check('get_page /features/internationalization', ok, r.text)
})
// covers: T4 — section 7 (Advanced) of #3168 / #5285: the rewritten bulk and rate-limiting pages
// are served. The old ones taught a selection v-model CroutonCollection doesn't have and a
// nuxthub-ratelimit set-up no app uses.
await run('get_page advanced/bulk-operations', async () => {
  const r = await call('get_page', { path: '/advanced/bulk-operations' })
  const ok = !r.isError && r.text.includes('deleteItems')
    && !r.text.includes('v-model:selected') && !r.text.includes('Page not found')
  check('get_page /advanced/bulk-operations', ok, r.text)
})
await run('get_page advanced/rate-limiting', async () => {
  const r = await call('get_page', { path: '/advanced/rate-limiting' })
  const ok = !r.isError && r.text.includes('cf-connecting-ip')
    && !r.text.includes('maxRequests') && !r.text.includes('Page not found')
  check('get_page /advanced/rate-limiting', ok, r.text)
})
// Built from parts so the repo-wide dead-link grep (T3) finds no literal link to the deleted page.
for (const gone of ['optimistic-updates'].map(p => `/advanced/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T3 — section 9 (Reference) of #3168 / #5294: the intro (with the term list) is found by
// a phrase only it has, the rewritten FAQ uses registered keys and no invented flag, and the
// glossary page is gone.
await run('search_docs reference intro', async () => {
  const r = await call('search_docs', { query: 'Each term below is one line with a link' })
  check('search_docs reference intro', !r.isError && r.text.includes('**Path:** /reference\n'), r.text)
})
await run('get_page reference/faq', async () => {
  const r = await call('get_page', { path: '/reference/faq' })
  const ok = !r.isError && r.text.includes('shopProducts')
    && !r.text.includes('useMetadata') && !r.text.includes('Page not found')
  check('get_page /reference/faq', ok, r.text)
})
// Built from parts so the repo-wide dead-link grep (T2) finds no literal link to the deleted page.
for (const gone of ['glossary'].map(p => `/reference/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T3 — section 10 (Guides, part 1) of #3168 / #5314: the five dropped guides are gone and
// their true parts are served from the pages that own each topic.
for (const [path, phrase] of [
  ['/fundamentals/data-operations', '@update:page'],
  ['/patterns/relations', '.global.vue'],
  ['/features/assets', '/images/']
]) {
  await run(`get_page ${path} moved text`, async () => {
    const r = await call('get_page', { path })
    check(`get_page ${path} has ${phrase}`, !r.isError && r.text.includes(phrase) && !r.text.includes('Page not found'), r.text)
  })
}
// Built from parts so the repo-wide dead-link grep (T2) finds no literal link to the deleted pages.
for (const gone of ['best-practices', 'pagination', 'asset-management', 'future-roadmap', 'custom-cardmini'].map(p => `/guides/${p}`)) {
  await run(`get_page ${gone} gone`, async () => {
    const r = await call('get_page', { path: gone })
    check(`get_page ${gone} is gone`, !r.isError && r.text.includes('Page not found'), r.text)
  })
}
// covers: T2
// #5326: the troubleshooting page is rewritten from the code, and the resource is served from it.
await run('get_page /guides/troubleshooting', async () => {
  const r = await call('get_page', { path: '/guides/troubleshooting' })
  check('get_page /guides/troubleshooting is the rewritten page', !r.isError && r.text.includes('Collection not found:') && !r.text.includes('useMetadata'), r.text)
})
await run('crouton://troubleshooting', async () => {
  const t = await readResource('crouton://troubleshooting')
  const ok = t.includes('Collection not found:') && !t.includes('PostgreSQL') && !t.includes('[layer]-[collection]')
  check('crouton://troubleshooting serves the page', ok, t)
})
// covers: T3
// #5332: upgrading, rollback and deployment are rewritten from the code.
for (const [path, has, hasNot] of [
  ['/guides/migration', 'changelogs start at', 'useTeamUtility'],
  ['/guides/rollback', 'Collection not found at', 'rollback-interactive'],
  ['/guides/deployment', 'inject-wrangler-env', 'PlanetScale']
]) {
  await run(`get_page ${path}`, async () => {
    const r = await call('get_page', { path })
    check(`get_page ${path} is the rewritten page`, !r.isError && r.text.includes(has) && !r.text.includes(hasNot), r.text)
  })
}
// covers: T2
// #5358: the overview, components, composables and field-types resources are served from the pages,
// getting-started no longer serves the empty section stub, and validate_schema points at crouton config.
for (const [uri, has, hasNot] of [
  ['crouton://overview', ['Not a runtime admin panel'], ['type: select', 'pnpm crouton generate']],
  ['crouton://components', ['CroutonFormReferenceSelect'], ['CroutonRelationSelect']],
  ['crouton://composables', ['useCollectionMutation', '@update:page'], ['useCollectionTable']],
  ['crouton://field-types', ['richText', 'optionsSelect'], ['helpers.mjs']],
  ['crouton://getting-started', [], ['/getting-started/.navigation']]
]) {
  await run(uri, async () => {
    const t = await readResource(uri)
    const ok = t.length > 0 && has.every(s => t.includes(s)) && !hasNot.some(s => t.includes(s))
    check(`${uri} serves the pages`, ok, t)
  })
}
await run('validate_schema next step', async () => {
  const schema = { name: { type: 'string', meta: { required: true, maxLength: 200 } }, description: { type: 'text' }, price: { type: 'decimal', meta: { precision: 10, scale: 2 } }, inStock: { type: 'boolean', meta: { default: true } } }
  const r = await call('validate_schema', { schema: JSON.stringify(schema) })
  check('validate_schema says npx crouton config', !r.isError && r.text.includes('npx crouton config') && !r.text.includes('--fields-file'), r.text)
})
await run('search_docs no match', async () => {
  const r = await call('search_docs', { query: 'zzqxnonsense123' })
  check('search_docs no match', !r.isError && r.text.includes('No documentation found'), r.text)
})
await run('llms-full.txt', async () => {
  const res = await fetch(`${base}/llms-full.txt`)
  check('GET /llms-full.txt', res.status === 200, `status ${res.status}`)
})
devServer?.kill()
process.exit(failed ? 1 : 0)
