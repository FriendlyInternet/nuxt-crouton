// #5945 — the test-site sign-in, driven with a fake fetch.
// Run: node --test scripts/eval-golden/site-sign-in.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signIn, runCli, REDIRECT_URI } from './site-sign-in.mjs'

const BASE = 'http://localhost:3000'

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...headers }
})

/**
 * A fake site. `over` replaces one step's answer: { [step]: (req) => Response }.
 * Every request is recorded as { step, url, init, body }.
 */
function fakeSite({ over = {}, authorize = '302' } = {}) {
  const calls = []
  let page = 0
  const answers = {
    resource: () => json({ resource: `${BASE}/mcp`, authorization_servers: [`${BASE}/api/auth`] }),
    'sign-up': () => {
      const headers = new Headers({ 'content-type': 'application/json' })
      headers.append('set-cookie', 'better-auth.session_token=abc; Path=/; HttpOnly')
      return new Response(JSON.stringify({ user: { id: 'u1' } }), { status: 200, headers })
    },
    'create-team': () => json({ id: 'org1' }),
    register: () => json({ client_id: 'client-1' }, 201),
    authorize: () => authorize === '302'
      ? new Response(null, { status: 302, headers: { location: '/auth/consent?client_id=client-1&sig=xyz' } })
      : json({ redirect: true, url: '/auth/consent?client_id=client-1&sig=xyz' }),
    consent: () => json({ url: `${REDIRECT_URI}?code=the-code&state=s` }),
    token: () => json({ access_token: 'access-token-123456789', token_type: 'Bearer' }),
    create_page: () => json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ pageId: `page-${++page}` }) }] } })
  }
  const stepOf = (url) => {
    const u = new URL(url)
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return 'resource'
    if (u.pathname === '/api/auth/sign-up/email') return 'sign-up'
    if (u.pathname === '/api/auth/organization/create') return 'create-team'
    if (u.pathname === '/api/auth/oauth2/register') return 'register'
    if (u.pathname === '/api/auth/oauth2/authorize') return 'authorize'
    if (u.pathname === '/api/auth/oauth2/consent') return 'consent'
    if (u.pathname === '/api/auth/oauth2/token') return 'token'
    if (u.pathname === '/mcp') return 'create_page'
    return `unexpected ${u.href}`
  }
  const fetch = async (url, init = {}) => {
    const step = stepOf(String(url))
    const body = init.body == null ? null : String(init.body)
    calls.push({ step, url: String(url), init, body })
    const fn = over[step] ?? answers[step]
    if (!fn) throw new Error(`the script fetched ${url}`)
    return fn({ url: String(url), init, body })
  }
  return { fetch, calls }
}

const SEED = [
  { title: 'About', slug: 'about', markdown: 'About us.' },
  { title: 'Contact', slug: 'contact', markdown: 'Write to us.' }
]

const header = (call, name) => new Headers(call.init.headers ?? {}).get(name)

test('the requests go out in order: resource → sign-up → team → register → authorize → consent → token → create_page per seed entry', async () => {
  const site = fakeSite()
  await signIn({ base: BASE, seed: SEED, fetch: site.fetch })
  assert.deepEqual(site.calls.map(c => c.step), [
    'resource', 'sign-up', 'create-team', 'register', 'authorize', 'consent', 'token', 'create_page', 'create_page'
  ])
})

test('sign-up, team creation and consent carry Origin: <base>; register carries neither cookie nor Origin', async () => {
  const site = fakeSite()
  await signIn({ base: BASE, seed: [], fetch: site.fetch })
  for (const step of ['sign-up', 'create-team', 'consent']) {
    assert.equal(header(site.calls.find(c => c.step === step), 'origin'), BASE, step)
  }
  for (const step of ['create-team', 'authorize', 'consent']) {
    assert.match(header(site.calls.find(c => c.step === step), 'cookie') ?? '', /better-auth\.session_token=abc/, step)
  }
  const reg = site.calls.find(c => c.step === 'register')
  assert.equal(header(reg, 'origin'), null)
  assert.equal(header(reg, 'cookie'), null)
  assert.deepEqual(JSON.parse(reg.body).redirect_uris, [REDIRECT_URI])
})

test('the PKCE challenge is the S256 hash of the verifier sent at the token step', async () => {
  const site = fakeSite()
  await signIn({ base: BASE, seed: [], fetch: site.fetch })
  const authorize = new URL(site.calls.find(c => c.step === 'authorize').url)
  const token = new URLSearchParams(site.calls.find(c => c.step === 'token').body)
  const verifier = token.get('code_verifier')
  assert.ok(verifier && verifier.length >= 43)
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'))
  assert.equal(authorize.searchParams.get('scope'), 'pages offline_access')
  assert.equal(authorize.searchParams.get('resource'), `${BASE}/mcp`)
  assert.equal(token.get('code'), 'the-code')
  assert.equal(token.get('resource'), `${BASE}/mcp`)
})

test('authorize answered by a 302 and by a 200 { redirect, url } lead to the same consent call', async () => {
  const a = fakeSite({ authorize: '302' })
  const b = fakeSite({ authorize: '200' })
  await signIn({ base: BASE, seed: [], fetch: a.fetch })
  await signIn({ base: BASE, seed: [], fetch: b.fetch })
  const consentA = JSON.parse(a.calls.find(c => c.step === 'consent').body)
  const consentB = JSON.parse(b.calls.find(c => c.step === 'consent').body)
  assert.deepEqual(consentA, { accept: true, oauth_query: 'client_id=client-1&sig=xyz' })
  assert.deepEqual(consentB, consentA)
  assert.equal(a.calls.find(c => c.step === 'authorize').init.redirect, 'manual')
})

test('the redirect URI is never fetched', async () => {
  const site = fakeSite()
  await signIn({ base: BASE, seed: SEED, fetch: site.fetch })
  assert.equal(site.calls.filter(c => c.url.startsWith(REDIRECT_URI)).length, 0)
  assert.equal(site.calls.filter(c => c.step.startsWith('unexpected')).length, 0)
})

for (const step of ['resource', 'sign-up', 'create-team', 'register', 'authorize', 'consent', 'token', 'create_page']) {
  test(`a non-2xx answer at ${step} fails naming that step`, async () => {
    const site = fakeSite({ over: { [step]: () => json({ message: 'nope' }, 400) } })
    await assert.rejects(signIn({ base: BASE, seed: SEED, fetch: site.fetch }), (e) => {
      const name = step === 'create_page' ? 'create_page #1' : step
      assert.ok(e.message.startsWith(`${name}: HTTP 400`), e.message)
      return true
    })
  })
}

test('a create_page answer with isError: true (HTTP 200) fails', async () => {
  const site = fakeSite({
    over: { create_page: () => json({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'slug already used' }] } }) }
  })
  await assert.rejects(signIn({ base: BASE, seed: SEED, fetch: site.fetch }), /create_page #1: tool error: slug already used/)
})

test('a create_page answer sent as an SSE data: line is read', async () => {
  const site = fakeSite({
    over: {
      create_page: () => new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"pageId":"sse-1"}' }] } })}\n\n`, {
        status: 200, headers: { 'content-type': 'text/event-stream' }
      })
    }
  })
  const out = await signIn({ base: BASE, seed: SEED.slice(0, 1), fetch: site.fetch })
  assert.deepEqual(out.pages, [{ id: 'sse-1', title: 'About', slug: 'about' }])
})

// ── seed blocks (#6075) ──
const HERE = new URL('.', import.meta.url).pathname
const readSeed = (id) => JSON.parse(readFileSync(join(HERE, 'site', `${id}.seed.json`), 'utf8'))
const createArgs = (site) => site.calls.filter(c => c.step === 'create_page').map(c => JSON.parse(c.body).params.arguments)

// covers: T2
test('a seed entry with blocks reaches create_page unchanged (TipTap nodes, height "screen" included); markdown entries as before', async () => {
  const seed = readSeed('layout-keep-add')
  const site = fakeSite()
  const out = await signIn({ base: BASE, seed, fetch: site.fetch })
  const [page, about] = createArgs(site)
  assert.deepEqual(page.blocks, seed[0].blocks)
  assert.equal(page.blocks[2].attrs.height, 'screen')
  assert.equal('markdown' in page, false)
  assert.deepEqual(about, { team: out.team, locale: 'en', title: 'About', slug: 'about', markdown: seed[1].markdown })
  assert.deepEqual(out.pages.map(p => p.slug), ['bookings-overview', 'about'])
})

// covers: T2
test('a markdown entry behaves as today: no blocks key in the create_page call', async () => {
  const site = fakeSite()
  await signIn({ base: BASE, seed: SEED, fetch: site.fetch })
  for (const a of createArgs(site)) { assert.equal('blocks' in a, false); assert.ok(a.markdown) }
})

// covers: T2
test('a create_page answer with warnings fails the step with the tool\'s text', async () => {
  const site = fakeSite({
    over: { create_page: () => json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ pageId: 'p1', warnings: ['block x is unknown', 'size dropped'] }) }] } }) }
  })
  await assert.rejects(signIn({ base: BASE, seed: readSeed('layout-keep-text'), fetch: site.fetch }), /create_page #1: warnings: block x is unknown; size dropped/)
  const empty = fakeSite({
    over: { create_page: () => json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ pageId: 'p1', warnings: [] }) }] } }) }
  })
  const ok = await signIn({ base: BASE, seed: SEED.slice(0, 1), fetch: empty.fetch })
  assert.equal(ok.pages[0].id, 'p1')
})

// covers: T2
// layout-keep-open reads add's seed file, no copy (#6095)
test('the three keep seed files hold TipTap nodes, not the flat answer-key shape, and are identical', () => {
  const add = readSeed('layout-keep-add')
  assert.deepEqual(readSeed('layout-keep-text'), add)
  assert.ok(!existsSync(join(HERE, 'site', 'layout-keep-open.seed.json')), 'layout-keep-open must not carry a copy of add\'s seed')
  const [heading, paragraph, pane] = add[0].blocks
  assert.deepEqual(heading, { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Bookings overview' }] })
  assert.deepEqual(paragraph, { type: 'paragraph', content: [{ type: 'text', text: 'Here staff keep an eye on all bookings.' }] })
  for (const b of add[0].blocks) { assert.equal('text' in b, false); assert.equal('level' in b, false) }
  assert.equal(pane.type, 'paneBlock')
  assert.equal(pane.attrs.height, 'screen')
  assert.equal(pane.attrs.layout.root.children.map(c => c.defaultSize).join('/'), '25/75')
  assert.deepEqual(add[1], readSeed('layout-staff')[1])
})

// covers: T5 (#6011)
test('keepSession: true also returns the session cookie; without it there is no cookie and no output carries it', async () => {
  const kept = await signIn({ base: BASE, seed: [], fetch: fakeSite().fetch, keepSession: true })
  assert.equal(kept.cookie, 'better-auth.session_token=abc')
  assert.deepEqual(Object.keys(kept).sort(), ['cookie', 'pages', 'team', 'token', 'url'])

  const site = fakeSite()
  const logs = []
  const out = await signIn({ base: BASE, seed: [], fetch: site.fetch, log: l => logs.push(l) })
  assert.deepEqual(Object.keys(out).sort(), ['pages', 'team', 'token', 'url'])
  const printed = JSON.stringify(out) + logs.join('\n')
  assert.ok(!printed.includes('session_token'))
  const password = JSON.parse(site.calls.find(c => c.step === 'sign-up').body).password
  assert.ok(!printed.includes(password))
})

/** A writable stream stand-in that keeps what was written. */
const sink = () => { const out = { text: '', write: (s) => { out.text += s; return true } }; return out }

// covers: T1 (#6042)
test('runCli --session-file writes the cookie to that file (0o600) and keeps it out of stdout; without it no file and the same stdout as before', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-sign-in-'))
  const file = join(dir, 'site-session')
  const stdout = sink()
  const stderr = sink()
  const code = await runCli(['--base', BASE, '--session-file', file], { fetch: fakeSite().fetch, stdout, stderr })
  assert.equal(code, 0, stderr.text)
  assert.equal(readFileSync(file, 'utf8'), 'better-auth.session_token=abc')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const printed = JSON.parse(stdout.text)
  assert.deepEqual(Object.keys(printed).sort(), ['pages', 'team', 'token', 'url'])
  assert.ok(!stdout.text.includes('session_token') && !stdout.text.includes('cookie'))
  assert.ok(!stderr.text.includes('session_token'))

  const plainOut = sink()
  const plainFile = join(dir, 'never')
  const plain = await runCli(['--base', BASE], { fetch: fakeSite().fetch, stdout: plainOut, stderr: sink() })
  assert.equal(plain, 0)
  assert.equal(existsSync(plainFile), false)
  const parsed = JSON.parse(plainOut.text)
  assert.deepEqual(Object.keys(parsed).sort(), ['pages', 'team', 'token', 'url'])
  assert.ok(plainOut.text.endsWith('}\n') && !plainOut.text.includes('session_token'))
})

// covers: T1 (#6042)
test('runCli: no --base exits 2, an unknown option exits 2, a failed sign-in exits 1', async () => {
  assert.equal(await runCli([], { fetch: fakeSite().fetch, stdout: sink(), stderr: sink() }), 2)
  assert.equal(await runCli(['--base', BASE, '--nope', 'x'], { fetch: fakeSite().fetch, stdout: sink(), stderr: sink() }), 2)
  const site = fakeSite({ over: { resource: () => json({ resource: 'http://elsewhere/mcp' }) } })
  const err = sink()
  assert.equal(await runCli(['--base', BASE], { fetch: site.fetch, stdout: sink(), stderr: err }), 1)
  assert.match(err.text, /resource:/)
})

test('a protected-resource answer naming another resource stops before sign-up', async () => {
  const site = fakeSite({ over: { resource: () => json({ resource: 'http://127.0.0.1:3000/mcp' }) } })
  await assert.rejects(signIn({ base: BASE, seed: SEED, fetch: site.fetch }), /resource: .*BETTER_AUTH_URL/)
  assert.deepEqual(site.calls.map(c => c.step), ['resource'])
})

test('the output has url, token, team and pages; the password is in no output', async () => {
  const site = fakeSite()
  const logs = []
  const out = await signIn({ base: `${BASE}/`, seed: SEED, fetch: site.fetch, log: l => logs.push(l) })
  assert.deepEqual(Object.keys(out).sort(), ['pages', 'team', 'token', 'url'])
  assert.equal(out.url, `${BASE}/mcp`)
  assert.equal(out.token, 'access-token-123456789')
  assert.match(out.team, /^pt-[0-9a-f]+$/)
  assert.deepEqual(out.pages, [
    { id: 'page-1', title: 'About', slug: 'about' },
    { id: 'page-2', title: 'Contact', slug: 'contact' }
  ])
  const password = JSON.parse(site.calls.find(c => c.step === 'sign-up').body).password
  assert.equal(password.length, 24)
  const printed = JSON.stringify(out) + logs.join('\n')
  assert.ok(!printed.includes(password))
  // The seeded create_page calls name the team and the en locale.
  const args = site.calls.filter(c => c.step === 'create_page').map(c => JSON.parse(c.body).params.arguments)
  assert.deepEqual(args.map(a => [a.team, a.locale, a.slug]), [[out.team, 'en', 'about'], [out.team, 'en', 'contact']])
})
