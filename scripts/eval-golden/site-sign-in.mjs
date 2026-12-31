#!/usr/bin/env node
// Sign in to a test site's connector the way Claude does, with no browser (#5945).
//
// Against a locally started site with the page tools (fixtures/with-page-tools):
// sign up a throwaway user, create a team, register a public OAuth client,
// authorize with PKCE, accept the consent, exchange the code for a token, then
// seed pages with the `create_page` tool. Prints one JSON object:
//   { "url": "<base>/mcp", "token": "<access token>", "team": "<slug>",
//     "pages": [{ "id", "title", "slug" }] }
//
// Node built-ins only: the test set's model job runs it on a plain runner.
//
//   node scripts/eval-golden/site-sign-in.mjs --base http://localhost:3000 --seed seed.json [--session-file <path>]
//   (--session-file: also write the sign-up session cookie to that file, mode 0o600; stdout never carries it, #6042)
//   (seed.json: [{ "title": "About", "slug": "about", "markdown": "Hello" }, …]; an entry may carry
//    `blocks` instead of `markdown`: TipTap nodes, passed to create_page as given; any warning fails the step, #6075)
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

export const REDIRECT_URI = 'https://claude.example/cb'
const ACCEPT_MCP = 'application/json, text/event-stream'

/** An error that names the step it happened in. */
class StepError extends Error {
  constructor(step, message) {
    super(`${step}: ${message}`)
    this.step = step
  }
}

async function bodyText(res) {
  try { return (await res.text()).slice(0, 300) } catch { return '' }
}

/** Throw a StepError for a non-2xx answer. */
async function expectOk(step, res) {
  if (res.status >= 200 && res.status < 300) return
  throw new StepError(step, `HTTP ${res.status} ${await bodyText(res)}`)
}

async function readJson(step, res) {
  const text = await res.text()
  try { return JSON.parse(text) } catch { throw new StepError(step, `not JSON: ${text.slice(0, 300)}`) }
}

/** The session cookie from a better-auth answer, as a Cookie header. */
function cookieFrom(res) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : [])
  return list.map(c => c.split(';')[0]).join('; ')
}

const random = n => randomBytes(n).toString('base64url')
const slugPart = () => randomBytes(5).toString('hex')

let rpcId = 0

/**
 * One page-tool call: JSON-RPC `tools/call` posted to `<base>/mcp`. Answers in
 * plain JSON or as an SSE `data:` line. A tool error comes back as HTTP 200
 * with `isError: true`; that is a failure too. Returns the parsed text of the
 * first content item (the page tools answer JSON text).
 */
export async function callTool(base, token, name, args = {}, fetchImpl = globalThis.fetch, step = name) {
  const res = await fetchImpl(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: ACCEPT_MCP,
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } })
  })
  await expectOk(step, res)
  const raw = await res.text()
  const line = raw.trimStart().startsWith('{') ? raw : raw.split('\n').find(l => l.startsWith('data:'))?.slice(5)
  if (!line) throw new StepError(step, `no JSON-RPC answer: ${raw.slice(0, 300)}`)
  let msg
  try { msg = JSON.parse(line) } catch { throw new StepError(step, `not JSON: ${line.slice(0, 300)}`) }
  if (msg.error) throw new StepError(step, `JSON-RPC error ${JSON.stringify(msg.error).slice(0, 300)}`)
  const result = msg.result
  const text = (result?.content ?? []).map(c => c.text).join('\n')
  if (!result || result.isError) throw new StepError(step, `tool error: ${text.slice(0, 300)}`)
  try { return JSON.parse(text) } catch { return text }
}

/**
 * The whole sign-in, then the seed. `fetch` is injected so the test can drive it.
 * `keepSession: true` also returns `cookie` (the sign-up session, for an e2e test
 * that calls the app's API or opens the site as that user, #6011). Only the CLI's
 * `--session-file` keeps it: written to that file with mode 0o600, never to stdout (#6042).
 * @param {{ base: string, seed?: Array<{ title: string, slug: string, markdown?: string }>, fetch?: typeof fetch, log?: (line: string) => void, keepSession?: boolean }} opts
 */
export async function signIn({ base, seed = [], fetch: fetchImpl = globalThis.fetch, log = () => {}, keepSession }) {
  base = String(base).replace(/\/+$/, '')
  const resource = `${base}/mcp`

  // 1. The protected-resource document must name <base>/mcp, else every token is refused later.
  let step = 'resource'
  let res = await fetchImpl(`${base}/.well-known/oauth-protected-resource/mcp`)
  await expectOk(step, res)
  const prm = await readJson(step, res)
  if (prm.resource !== resource) {
    throw new StepError(step, `the site names resource "${prm.resource}", not "${resource}": --base must equal the site's BETTER_AUTH_URL`)
  }
  log('resource ok')

  // 2. A throwaway user. The password is never printed.
  step = 'sign-up'
  const id = slugPart()
  const email = `page-tools-${id}@example.com`
  const password = random(18).slice(0, 24)
  res = await fetchImpl(`${base}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ email, password, name: `Page tools ${id}` })
  })
  await expectOk(step, res)
  const cookie = cookieFrom(res)
  if (!cookie) throw new StepError(step, 'no session cookie in the answer')
  log(`signed up ${email}`)

  // 3. A team for the pages.
  step = 'create-team'
  const team = `pt-${id}`
  res = await fetchImpl(`${base}/api/auth/organization/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: base },
    body: JSON.stringify({ name: `Page tools ${id}`, slug: team })
  })
  await expectOk(step, res)
  log(`team ${team}`)

  // 4. A public client, registered the way Claude registers (no cookie, no Origin).
  step = 'register'
  res = await fetchImpl(`${base}/api/auth/oauth2/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'site-sign-in (test set)'
    })
  })
  await expectOk(step, res)
  const clientId = (await readJson(step, res)).client_id
  if (!clientId) throw new StepError(step, 'no client_id in the answer')

  // 5. Authorize with PKCE. The answer is a 302 to the consent page, or a 200 { redirect, url }.
  step = 'authorize'
  const verifier = random(32)
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const authorize = new URL(`${base}/api/auth/oauth2/authorize`)
  authorize.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT_URI,
    scope: 'pages offline_access', state: random(8), code_challenge: challenge,
    code_challenge_method: 'S256', resource
  }).toString()
  res = await fetchImpl(authorize.toString(), { headers: { cookie }, redirect: 'manual' })
  let next
  if (res.status >= 300 && res.status < 400) {
    next = res.headers.get('location')
  } else {
    await expectOk(step, res)
    const json = await readJson(step, res)
    next = json?.url
  }
  if (!next) throw new StepError(step, `no consent address in the answer (HTTP ${res.status})`)
  const oauthQuery = new URL(next, base).search.slice(1)

  // 6. Accept the consent. The answer's url carries the code; it is never fetched.
  step = 'consent'
  res = await fetchImpl(`${base}/api/auth/oauth2/consent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: base },
    body: JSON.stringify({ accept: true, oauth_query: oauthQuery })
  })
  await expectOk(step, res)
  const back = (await readJson(step, res))?.url
  if (!back) throw new StepError(step, 'no url in the answer')
  const code = new URL(back, base).searchParams.get('code')
  if (!code) throw new StepError(step, 'no code in the returned url')

  // 7. Code → token.
  step = 'token'
  res = await fetchImpl(`${base}/api/auth/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI,
      client_id: clientId, code_verifier: verifier, resource
    }).toString()
  })
  await expectOk(step, res)
  const token = (await readJson(step, res))?.access_token
  if (!token) throw new StepError(step, 'no access_token in the answer')
  log('token ok')

  // 8. Seed the pages through the page tool, one per entry.
  const pages = await seedPages(base, token, team, seed, fetchImpl)

  return withSession({ url: resource, token, team, pages }, cookie, keepSession)
}

/**
 * Create one page per seed entry with the `create_page` tool; returns { id, title, slug } per page.
 * @param {{ title: string, slug: string, markdown?: string, blocks?: unknown[] }[]} seed `blocks` (TipTap
 *   nodes) go to create_page unchanged; a `warnings` answer fails the step (#6075).
 */
async function seedPages(base, token, team, seed, fetchImpl) {
  const pages = []
  for (const [i, entry] of seed.entries()) {
    const out = await callTool(base, token, 'create_page', {
      team, locale: 'en', title: entry.title, slug: entry.slug,
      ...(entry.blocks ? { blocks: entry.blocks } : entry.markdown ? { markdown: entry.markdown } : {})
    }, fetchImpl, `create_page #${i + 1}`)
    if (out?.warnings?.length) throw new StepError(`create_page #${i + 1}`, `warnings: ${out.warnings.join('; ')}`)
    if (!out?.pageId) throw new StepError(`create_page #${i + 1}`, 'no pageId in the answer')
    pages.push({ id: out.pageId, title: entry.title, slug: entry.slug })
  }
  return pages
}

/** The output, plus the session `cookie` only when the caller asked to keep it (#6011). */
function withSession(out, cookie, keepSession) {
  return keepSession === true ? { ...out, cookie } : out
}

/**
 * The CLI, callable from a test (#6042). Returns the exit code. `--session-file <path>` keeps the
 * sign-up session: the cookie goes to that file (mode 0o600) and is left out of stdout.
 */
export async function runCli(argv, { fetch: fetchImpl = globalThis.fetch, stdout = process.stdout, stderr = process.stderr } = {}) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { base: { type: 'string' }, seed: { type: 'string' }, 'session-file': { type: 'string' } } }))
  } catch (e) {
    stderr.write(`site-sign-in: ${e?.message ?? e}\n`)
    return 2
  }
  if (!values.base) {
    stderr.write('usage: node scripts/eval-golden/site-sign-in.mjs --base <url> [--seed <file.json>] [--session-file <path>]\n')
    return 2
  }
  try {
    const seed = values.seed ? JSON.parse(readFileSync(values.seed, 'utf8')) : []
    if (!Array.isArray(seed)) throw new StepError('seed', 'the seed file must hold a JSON list')
    const sessionFile = values['session-file']
    const out = await signIn({
      base: values.base, seed, fetch: fetchImpl,
      log: line => stderr.write(`site-sign-in: ${line}\n`),
      ...(sessionFile ? { keepSession: true } : {})
    })
    if (sessionFile) {
      const { cookie, ...rest } = out
      writeFileSync(sessionFile, cookie, { mode: 0o600 })
      stdout.write(`${JSON.stringify(rest)}\n`)
    } else {
      stdout.write(`${JSON.stringify(out)}\n`)
    }
    return 0
  } catch (e) {
    stderr.write(`site-sign-in: ${e?.message ?? e}\n`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await runCli(process.argv.slice(2)))
