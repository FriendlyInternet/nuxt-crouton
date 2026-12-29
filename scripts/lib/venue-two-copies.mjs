// Two copies of the kassa venue bundle (#5905) — an "online" copy and a "Pi"
// copy, each from its own temp folder. The Pi is set up exactly the way the
// installer sets up a real box: its env comes from `install.sh --dry-run`'s
// systemd unit plus a device.env written from a real pairing claim. Then it
// must pair and sync with the online copy (menu, PIN, orders online and
// offline, no sign-up, live price, no accounts), and its address must show the
// till screen while the online copy still sends `/` to the login (g10, #5964).
// g11 (#6020): a stand-in printer and "Local device" chosen online reach the
// Pi, which then prints its own orders exactly once, also offline.
// g12 (opt-in, VENUE_SHOTS_DIR set) photographs the till screens.
//
// Node built-ins only (scripts/bare-node-imports.test.mjs): `@libsql/client` is
// loaded from the copied bundle. The pure helpers are tested in
// scripts/venue-two-copies.test.mjs.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const INSTALL_SH = join(ROOT, 'apps/kassa/deploy/install.sh')

// ── Pure helpers ────────────────────────────────────────────────────────────

/** `{KEY: value}` from a systemd unit's `Environment=` lines (not `EnvironmentFile=`). */
export function parseUnitEnvironment(unitText) {
  const env = {}
  for (const line of unitText.split('\n')) {
    const m = /^\s*Environment=([^=\s]+)=(.*)$/.exec(line)
    if (m) env[m[1]] = m[2]
  }
  return env
}

/** `{KEY: value}` from an env file; blank and `#` lines skipped, the last value wins. */
export function parseEnvFile(text) {
  const env = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1)
  }
  return env
}

/** The device.env text install.sh writes after a claim — the same keys, in the same order. */
export function deviceEnvText(claim, apiUrl) {
  const c = claim ?? {}
  return [
    `CROUTON_SALES_DEVICE_ID=${c.deviceId ?? ''}`,
    `CROUTON_SALES_DEVICE_SECRET=${c.deviceSecret ?? ''}`,
    `FANFARE_DEVICE_ID=${c.deviceId ?? ''}`,
    `FANFARE_ORG_ID=${c.orgId ?? ''}`,
    `FANFARE_EVENT_ID=${c.eventId ?? ''}`,
    `FANFARE_DEVICE_TOKEN=${c.token ?? ''}`,
    `FANFARE_DEVICE_SECRET=${c.deviceSecret ?? ''}`,
    `FANFARE_API_URL=${apiUrl}`
  ].join('\n') + '\n'
}

/** The keys install.sh writes into device.env (between `cat > "$DEVICE_FILE" <<EOF` and `EOF`). */
export function installerDeviceEnvKeys(installShText) {
  const lines = installShText.split('\n')
  const start = lines.findIndex(l => l.includes('cat > "$DEVICE_FILE" <<EOF'))
  if (start < 0) return []
  const keys = []
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === 'EOF') break
    const m = /^([A-Z][A-Z0-9_]*)=/.exec(line)
    if (m) keys.push(m[1])
  }
  return keys
}

const PI_ONLY_KEY = /^(?:CROUTON_SALES_|FANFARE_)|^NUXT_PUBLIC_CROUTON_AUTH_(?:SIGNUP|UI_REDIRECTS_UNAUTHENTICATED)$/

/** A copy of `base` without any of the Pi's variables. */
export function cleanEnv(base) {
  return Object.fromEntries(Object.entries(base ?? {}).filter(([k]) => !PI_ONLY_KEY.test(k)))
}

/**
 * What is wrong with the start pages (#5964), one string per broken rule; [] when all is well.
 * `root`/`admin` are `{ status, location }`, each `till` is `{ status, json }`.
 */
export function startPageProblems({ slug, pi, online }) {
  const want = { teamSlug: slug, eventSlug: 'two-copies' }
  const rules = [
    ['Pi /', pi.root, a => a.status === 200, '200'],
    ['Pi till', pi.till, a => a.status === 200 && sameJson(a.json, want), `200 ${JSON.stringify(want)}`],
    ['Pi signed-out admin', pi.admin, isTillRedirect, '302 → /?redirect=…'],
    ['online /', online.root, isLoginRedirect, '302 → /auth/login'],
    ['online till', online.till, a => a.status === 404, '404']
  ]
  return rules.filter(([, answer, ok]) => !ok(answer)).map(([what, answer, , wanted]) => `${what} answered ${describe(answer)} (want ${wanted})`)
}

/** Same keys and values (JSON order-insensitive for two flat objects). */
const sameJson = (got, want) => JSON.stringify(Object.entries(got ?? {}).sort()) === JSON.stringify(Object.entries(want).sort())
const isTillRedirect = a => a.status === 302 && (a.location ?? '').startsWith('/?redirect=') && !a.location.includes('/auth/login')
const isLoginRedirect = a => a.status === 302 && (a.location ?? '').endsWith('/auth/login')
const describe = a => [a.status, a.location ? `→ ${a.location}` : '', a.json === undefined ? '' : JSON.stringify(a.json)].filter(Boolean).join(' ')

/** The Pi's env: clean base, its port/origin, then the unit, then device.env (an EnvironmentFile wins). */
export function piEnv({ base, port, origin, unit, device }) {
  return {
    ...cleanEnv(base),
    NITRO_PORT: String(port),
    NITRO_HOST: '127.0.0.1',
    BETTER_AUTH_SECRET: 'venue-check',
    BETTER_AUTH_URL: origin,
    ...unit,
    ...device
  }
}

// ── Process helpers ─────────────────────────────────────────────────────────

export const freePort = () => new Promise((ok, ko) => {
  const s = createServer()
  s.once('error', ko)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

export const sleep = ms => new Promise(r => setTimeout(r, ms))

/** Spawn `node <out>/server/index.mjs`; the child once /auth/login answers 200 within 30 s, else null. */
export async function startBundle({ out, cwd, port, env, onLog }) {
  const child = spawn(process.execPath, [join(out, 'server/index.mjs')], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', d => onLog?.(String(d)))
  child.stderr.on('data', d => onLog?.(String(d)))
  const origin = `http://127.0.0.1:${port}`
  for (let t = 0; t < 60 && child.exitCode === null; t++) {
    const status = await fetch(`${origin}/auth/login`).then(x => x.status, () => 0)
    if (status === 200) return child
    await sleep(500)
  }
  onLog?.(`\n[venue-check] /auth/login not 200 within 30 s (exit ${child.exitCode})\n`)
  await stopBundle(child)
  return null
}

/** SIGTERM, wait up to 5 s, then SIGKILL. */
export async function stopBundle(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(r => child.once('exit', r))
  child.kill('SIGTERM')
  const done = await Promise.race([exited.then(() => true), sleep(5000).then(() => false)])
  if (!done) { child.kill('SIGKILL'); await exited }
}

/** Poll `fn` every 1 s until truthy; elapsed ms, or null after `ms`. */
export async function waitFor(_label, fn, ms = 90000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await Promise.resolve().then(fn).catch(() => false)) return Date.now() - t0
    await sleep(1000)
  }
  return null
}

// ── Database + HTTP helpers ─────────────────────────────────────────────────

async function query(out, dbPath, sql, args = []) {
  const { createClient } = await import(pathToFileURL(join(out, 'server/node_modules/@libsql/client/lib-esm/node.js')).href)
  const client = createClient({ url: pathToFileURL(dbPath).href })
  try { return (await client.execute({ sql, args })).rows } finally { client.close() }
}

const count = async (out, dbPath, sql, args) => Number((await query(out, dbPath, sql, args))[0]?.n ?? -1)

function send(origin, method, path, body, headers = {}) {
  return fetch(`${origin}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

/** `{ status, json, text }` of a request. */
async function call(origin, method, path, body, headers) {
  const res = await send(origin, method, path, body, headers)
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, text: text.slice(0, 200) }
}

/** `{ status, location, json }` of a GET that does not follow redirects. */
async function peek(origin, path) {
  const res = await fetch(`${origin}${path}`, { redirect: 'manual' })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, location: res.headers.get('location') ?? '', json }
}

const idOf = json => json?.id ?? json?.data?.id ?? json?.[0]?.id

// ── The steps (g1–g12) ───────────────────────────────────────────────────────
// Each returns true on success; the first false stops the rest (they build on it).

async function onlineCreate(s, what, body) {
  const res = await call(s.online.origin, 'POST', `/api/teams/${s.online.teamId}/sales-${what}`, body, { cookie: s.online.cookie })
  if (res.status !== 200 || !idOf(res.json)) throw new Error(`create ${what} answered ${res.status}: ${res.text}`)
  return idOf(res.json)
}

async function makeMenu(s) {
  s.eventId = await onlineCreate(s, 'events', {
    title: 'Two copies', slug: 'two-copies', status: 'active', isCurrent: true, requiresClient: false, helperPin: s.pin
  })
  const eventId = s.eventId
  s.locationId = await onlineCreate(s, 'locations', { eventId, title: 'Bar' })
  s.categoryId = await onlineCreate(s, 'categories', { eventId, title: 'Drinks' })
  s.productId = await onlineCreate(s, 'products', {
    eventId, categoryId: s.categoryId, locationId: s.locationId, title: 'Cola', price: 2.5
  })
}

async function claimDevice(s) {
  const { origin, teamId, cookie } = s.online
  const code = await call(origin, 'POST', `/api/crouton-sales/teams/${teamId}/devices/pairing-codes`, { eventId: s.eventId }, { cookie })
  if (code.status !== 200 || !code.json?.code) throw new Error(`pairing code answered ${code.status}: ${code.text}`)
  const claim = await call(origin, 'POST', '/api/crouton-sales/devices/claim', { code: code.json.code, deviceName: 'two-copies-pi' })
  if (claim.status !== 200 || !claim.json?.deviceId) throw new Error(`claim answered ${claim.status}: ${claim.text}`)
  return claim.json
}

function installerUnit(s) {
  const res = spawnSync('bash', [INSTALL_SH, '--dry-run', '--skip-claim', '--release', 'venue-test'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, FANFARE_ETC_DIR: s.etc, FANFARE_API_URL: '' }
  })
  if (res.status !== 0) throw new Error(`install.sh --dry-run exited ${res.status}: ${res.stderr.slice(-300)}`)
  return parseUnitEnvironment(res.stdout)
}

async function g1Paired(s, r) {
  try {
    await makeMenu(s)
    const claim = await claimDevice(s)
    mkdirSync(s.etc, { recursive: true })
    writeFileSync(s.deviceFile, deviceEnvText(claim, s.online.origin))
    s.unit = installerUnit(s)
  } catch (e) {
    r.fail(`g1) ${e.message}`)
    return false
  }
  const want = {
    NUXT_PUBLIC_CROUTON_AUTH_SIGNUP: 'invite',
    NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED: '/',
    CROUTON_SALES_CLOUD_SYNC: '1',
    CROUTON_SALES_CLOUD_SYNC_URL: `${s.online.origin}/api/crouton-sales/sync/ingest`
  }
  const wrong = Object.entries(want).filter(([k, v]) => s.unit[k] !== v).map(([k, v]) => `${k}=${s.unit[k] ?? '(missing)'} (want ${v})`)
  if (wrong.length) { r.fail(`g1) install.sh's unit is wrong: ${wrong.join(', ')}`); return false }
  r.pass('g1) online event + menu made, device paired with a real code, install.sh --dry-run switches sync on')
  return true
}

async function g2PiStarts(s, r) {
  cpSync(s.ctx.out, join(s.dir, 'output'), { recursive: true })
  const mig = spawnSync(process.execPath, [join(s.dir, 'output/server/migrate.mjs')], { cwd: s.dir, encoding: 'utf8' })
  if (mig.status !== 0) { r.fail(`g2) Pi migrate exited ${mig.status}: ${(mig.stdout + mig.stderr).slice(-300)}`); return false }
  s.piPort = await freePort()
  s.piOrigin = `http://127.0.0.1:${s.piPort}`
  const env = piEnv({
    base: process.env, port: s.piPort, origin: s.piOrigin, unit: s.unit, device: parseEnvFile(readFileSync(s.deviceFile, 'utf8'))
  })
  s.pi = await startBundle({ out: join(s.dir, 'output'), cwd: s.dir, port: s.piPort, env, onLog: (d) => { s.piLog += d } })
  if (!s.pi) { r.fail('g2) the Pi copy did not start (/auth/login not 200 within 30 s)'); return false }
  r.pass(`g2) Pi copy started from its own temp folder (${mig.stdout.trim()})`)
  return true
}

async function g3Menu(s, r) {
  const ms = await waitFor('menu', async () =>
    await count(s.ctx.out, s.piDb, 'select count(*) as n from sales_events where id = ?', [s.eventId]) === 1
    && await count(s.ctx.out, s.piDb, 'select count(*) as n from sales_products where id = ?', [s.productId]) === 1
    && await count(s.ctx.out, s.piDb, 'select count(*) as n from sales_locations where id = ?', [s.locationId]) === 1)
  if (ms === null) { r.fail('g3) event, product and location did not reach the Pi within 90 s'); return false }
  r.pass(`g3) event, product and location on the Pi after ${ms} ms`)
  return true
}

async function g4Pin(s, r) {
  const res = await call(s.piOrigin, 'POST', '/api/auth/scoped-access/redeem', {
    teamId: s.online.slug, resourceType: 'event', resourceId: s.eventId, secret: s.pin, displayName: 'Helper'
  })
  if (res.status !== 200 || !res.json?.token) { r.fail(`g4) PIN redeem on the Pi answered ${res.status}: ${res.text}`); return false }
  s.token = res.json.token
  r.pass('g4) the event\'s PIN works on the Pi')
  return true
}

async function piOrder(s) {
  const res = await call(s.piOrigin, 'POST', `/api/crouton-sales/events/${s.eventId}/orders`,
    { items: [{ productId: s.productId, quantity: 1 }] }, { 'x-scoped-token': s.token })
  if (res.status !== 200 || !res.json?.order?.id) throw new Error(`Pi order answered ${res.status}: ${res.text}`)
  return res.json.order.id
}

const onlineHas = (s, ids) => async () => {
  for (const id of ids) {
    if (await count(s.ctx.out, s.onlineDb, 'select count(*) as n from sales_orders where id = ?', [id]) !== 1) return false
  }
  return true
}

async function g5OrderOnline(s, r) {
  try { s.order1 = await piOrder(s) } catch (e) { r.fail(`g5) ${e.message}`); return false }
  const ms = await waitFor('order 1', onlineHas(s, [s.order1]))
  if (ms === null) { r.fail('g5) the Pi\'s order did not reach the online copy within 90 s'); return false }
  r.pass(`g5) Pi order online after ${ms} ms`)
  return true
}

const pushFailures = s => (s.piLog.match(/cloud sync push failed/g) ?? []).length

async function offlineOrder(s) {
  const before = pushFailures(s)
  await s.online.stop()
  s.order2 = await piOrder(s)
  if (await waitFor('push failed', () => pushFailures(s) > before) === null) {
    throw new Error('the Pi logged no "cloud sync push failed" within 90 s while the online copy was stopped')
  }
  if (!await s.online.start()) throw new Error('the online copy did not start again')
}

async function g6Offline(s, r) {
  try { await offlineOrder(s) } catch (e) { r.fail(`g6) ${e.message}`); return false }
  const ms = await waitFor('both orders', onlineHas(s, [s.order1, s.order2]))
  if (ms === null) { r.fail('g6) the order taken offline did not reach the online copy within 90 s of its restart'); return false }
  const n = await count(s.ctx.out, s.onlineDb, 'select count(*) as n from sales_orders where eventId = ?', [s.eventId])
  if (n !== 2) { r.fail(`g6) the online copy has ${n} orders for the event (want 2, exactly once)`); return false }
  r.pass(`g6) offline order sent after the online copy came back (${ms} ms), 2 orders online, each once`)
  return true
}

async function g7NoSignUp(s, r) {
  const email = `pi-signup-${Date.now()}@example.com`
  const res = await call(s.piOrigin, 'POST', '/api/auth/sign-up/email', { email, password: 'venue-check-password-1', name: 'Pi' })
  const n = await count(s.ctx.out, s.piDb, 'select count(*) as n from user where email = ?', [email])
  if (n !== 0) { r.fail(`g7) sign-up on the Pi made ${n} account(s) (status ${res.status})`); return false }
  r.pass(`g7) sign-up on the Pi made no account (status ${res.status})`)
  return true
}

async function g8Price(s, r) {
  const { origin, teamId, cookie } = s.online
  const res = await call(origin, 'PATCH', `/api/teams/${teamId}/sales-products/${s.productId}`, { price: 3.75 }, { cookie })
  if (res.status !== 200) { r.fail(`g8) price PATCH online answered ${res.status}: ${res.text}`); return false }
  const ms = await waitFor('price', async () =>
    Number((await query(s.ctx.out, s.piDb, 'select price from sales_products where id = ?', [s.productId]))[0]?.price) === 3.75)
  if (ms === null) { r.fail('g8) the new price did not reach the Pi within 90 s'); return false }
  r.pass(`g8) new price on the Pi after ${ms} ms`)
  return true
}

/** What is wrong with the Pi's single organization row, or ''. */
function orgProblem(rows, online) {
  if (rows.length !== 1) return `${rows.length} organization rows (want 1)`
  const o = rows[0]
  const wrong = []
  if (o.id !== online.teamId) wrong.push(`id ${o.id}`)
  if (o.slug !== online.slug) wrong.push(`slug ${o.slug}`)
  if (o.name !== online.name) wrong.push(`name ${o.name}`)
  for (const k of ['logo', 'metadata', 'ownerId']) if (o[k] !== null) wrong.push(`${k} not null`)
  for (const k of ['personal', 'isDefault']) if (Number(o[k]) !== 0) wrong.push(`${k} ${o[k]}`)
  if (o.createdAt === null) wrong.push('createdAt null')
  return wrong.join(', ')
}

async function g9NothingPrivate(s, r) {
  const counts = {}
  for (const t of ['user', 'account', 'member']) counts[t] = await count(s.ctx.out, s.piDb, `select count(*) as n from ${t}`)
  const held = Object.entries(counts).filter(([, n]) => n !== 0).map(([t, n]) => `${t} ${n}`)
  const org = orgProblem(await query(s.ctx.out, s.piDb, 'select * from organization'), s.online)
  if (held.length || org) { r.fail(`g9) the Pi holds private data: ${[...held, org].filter(Boolean).join('; ')}`); return false }
  r.pass('g9) the Pi holds no user, account or member; one organization row with only the team\'s id, name and slug')
  return true
}

async function g10StartPage(s, r) {
  const pi = {
    root: await peek(s.piOrigin, '/'),
    till: await peek(s.piOrigin, '/api/crouton-sales/till'),
    admin: await peek(s.piOrigin, `/admin/${s.online.slug}/sales/events`)
  }
  const online = {
    root: await peek(s.online.origin, '/'),
    till: await peek(s.online.origin, '/api/crouton-sales/till')
  }
  const problems = startPageProblems({ slug: s.online.slug, pi, online })
  if (problems.length) { r.fail('g10) ' + problems.join('; ')); return false }
  r.pass('g10) Pi start page: / answers 200, till endpoint gives the team and current event, signed-out admin goes to /?redirect=…; online: / → /auth/login, till 404')
  return true
}

/**
 * A stand-in ESC/POS printer on 127.0.0.1: answers each connection's status
 * queries with three "all good" bytes (0x12) and counts tickets. The drainer
 * opens two connections per ticket, the first with only the 9 status bytes,
 * so only a connection carrying more than 9 bytes counts as a ticket.
 */
function fakePrinter() {
  const printer = { tickets: 0, port: 0, server: null }
  printer.server = createServer((socket) => {
    let bytes = 0
    let answered = false
    socket.on('data', (d) => {
      bytes += d.length
      if (!answered) { answered = true; socket.write(Buffer.from([0x12, 0x12, 0x12])) }
    })
    socket.on('error', () => {})
    socket.on('close', () => { if (bytes > 9) printer.tickets++ })
  })
  return new Promise((ok, ko) => {
    printer.server.once('error', ko)
    printer.server.listen(0, '127.0.0.1', () => { printer.port = printer.server.address().port; ok(printer) })
  })
}

const piJobs = (s, orderId, status) => count(s.ctx.out, s.piDb,
  `select count(*) as n from print_jobs where ref_id = ?${status === undefined ? '' : ' and status = ?'}`,
  status === undefined ? [orderId] : [orderId, status])

async function setTransport(s, transport) {
  const { origin, teamId, cookie } = s.online
  const res = await call(origin, 'PUT', `/api/crouton-sales/teams/${teamId}/events/${s.eventId}/print-transport`, { transport }, { cookie })
  if (res.status !== 200) throw new Error(`print-transport PUT ${transport} online answered ${res.status}: ${res.text}`)
  const ms = await waitFor(`transport ${transport}`, async () =>
    (await query(s.ctx.out, s.piDb, 'select transport from print_transports where event_id = ?', [s.eventId]))[0]?.transport === transport)
  if (ms === null) throw new Error(`"${transport}" chosen online did not reach the Pi within 90 s`)
  return ms
}

/** Throws with the first fact that does not hold; returns the facts that did. */
async function printsOnThePi(s, printer) {
  const { origin, teamId, cookie } = s.online
  const facts = []
  const printerId = await onlineCreate(s, 'printers', {
    eventId: s.eventId, locationId: s.locationId, title: 'Bar printer', ipAddress: '127.0.0.1', port: String(printer.port)
  })
  if (await waitFor('printer', async () =>
    await count(s.ctx.out, s.piDb, 'select count(*) as n from sales_printers where id = ?', [printerId]) === 1) === null) {
    throw new Error('the printer added online did not reach the Pi within 90 s')
  }
  facts.push(`printer + "Local device" on the Pi after ${await setTransport(s, 'local-drainer')} ms`)

  s.order3 = await piOrder(s)
  if (await waitFor('ticket 1', () => printer.tickets === 1) === null) throw new Error(`the Pi order reached the printer ${printer.tickets} times within 90 s (want 1)`)
  await sleep(6000)
  if (printer.tickets !== 1) throw new Error(`the Pi order reached the printer ${printer.tickets} times (want exactly 1)`)
  if (await piJobs(s, s.order3, '2') !== 1) throw new Error('the Pi order\'s print job is not done on the Pi')
  if (await waitFor('online job done', async () =>
    await count(s.ctx.out, s.onlineDb, 'select count(*) as n from print_jobs where ref_id = ? and status = ?', [s.order3, '2']) === 1) === null) {
    throw new Error('the Pi order\'s print job is not done on the online copy within 90 s')
  }
  facts.push('a Pi order printed exactly once, its job done on both copies')

  if (await waitFor('heartbeat', async () =>
    !!(await call(origin, 'GET', `/api/crouton-sales/teams/${teamId}/events/${s.eventId}/print-transport`, undefined, { cookie })).json?.lastDrainerTickAt) === null) {
    throw new Error('the online print-transport endpoint gave no lastDrainerTickAt within 90 s')
  }
  facts.push('online shows the Pi\'s printing as alive')

  await s.online.stop()
  try {
    s.order4 = await piOrder(s)
    if (await waitFor('ticket 2', () => printer.tickets === 2) === null) throw new Error(`with the online copy stopped the printer got ${printer.tickets} tickets within 90 s (want 2)`)
  } finally {
    if (!await s.online.start()) throw new Error('the online copy did not start again')
  }
  facts.push('a second order printed with the online copy stopped')

  await setTransport(s, 'router-spooler')
  s.order5 = await piOrder(s)
  await sleep(8000)
  if (printer.tickets !== 2) throw new Error(`after switching to the router online the printer got ${printer.tickets} tickets (want 2)`)
  if (await piJobs(s, s.order5, '0') !== 1) throw new Error('after switching to the router the new order\'s job is not pending on the Pi')
  facts.push('after switching to the router online the Pi sent nothing')

  const old = await piJobs(s, s.order1) + await piJobs(s, s.order2)
  if (old !== 0) throw new Error(`the g5/g6 orders (made before the printer) have ${old} print job(s) (want 0)`)
  facts.push('the g5/g6 orders have no print job')
  return facts
}

async function g11Prints(s, r) {
  let printer
  try {
    printer = await fakePrinter()
    const prev = s.cleanup
    s.cleanup = async () => { printer.server.close(); await prev() }
    const facts = await printsOnThePi(s, printer)
    r.pass(`g11) ${facts.join('; ')}`)
    return true
  } catch (e) {
    r.fail(`g11) ${e.message}`)
    return false
  }
}

const SHOT_EXTRA_PRODUCTS = 15

const NEXT_HELPER = /Volgende helper|Next helper|Bénévole suivant/

/** One width: PIN form, kassa with "Volgende helper" (then hand over once), returns the page. */
async function shootTill(s, browser, dir, width, height) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(`${s.piOrigin}/`, { waitUntil: 'networkidle' })
  const name = page.locator('input[autocomplete="name"]')
  await name.waitFor({ timeout: 30000 })
  await page.screenshot({ path: join(dir, `till-pin-${width}.png`), fullPage: true })
  await name.fill('Helper')
  await page.locator('input[aria-label], [data-slot="base"] input, input[inputmode="numeric"]').first().click().catch(() => {})
  await page.keyboard.type(s.pin)
  await page.locator('button[type="submit"]').click()
  const next = page.getByRole('button', { name: NEXT_HELPER })
  await next.waitFor({ timeout: 30000 })
  await page.screenshot({ path: join(dir, `till-kassa-${width}.png`), fullPage: true })
  await next.click()
  await name.waitFor({ timeout: 30000 })
  return page
}

async function g12Shots(s, r) {
  const dir = process.env.VENUE_SHOTS_DIR
  if (!dir) return true
  let chromium
  try { ({ chromium } = await import('playwright-core')) } catch (e) { r.fail(`g12) playwright-core not loadable: ${e.message}`); return false }
  mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || '/usr/bin/google-chrome' })
  try {
    // A long menu (16 products), so the pictures show that only the product list
    // scrolls and the cart bar stays at the bottom of the screen.
    for (let i = 1; i <= SHOT_EXTRA_PRODUCTS; i++) {
      await onlineCreate(s, 'products', {
        eventId: s.eventId, categoryId: s.categoryId, locationId: s.locationId, title: `Product ${i}`, price: 1 + i / 10
      })
    }
    const menuMs = await waitFor('long menu', async () =>
      await count(s.ctx.out, s.piDb, 'select count(*) as n from sales_products where eventId = ?', [s.eventId]) >= SHOT_EXTRA_PRODUCTS + 1)
    if (menuMs === null) throw new Error(`${SHOT_EXTRA_PRODUCTS} extra products did not reach the Pi within 90 s`)
    const sizes = [[390, 844], [768, 1024]]
    const pages = []
    for (const [w, h] of sizes) pages.push(await shootTill(s, browser, dir, w, h))
    const { origin, teamId, cookie } = s.online
    const res = await call(origin, 'PATCH', `/api/teams/${teamId}/sales-events/${s.eventId}`, { isCurrent: false }, { cookie })
    if (res.status !== 200) throw new Error(`isCurrent PATCH online answered ${res.status}: ${res.text}`)
    const ms = await waitFor('not current', async () =>
      Number((await query(s.ctx.out, s.piDb, 'select isCurrent from sales_events where id = ?', [s.eventId]))[0]?.isCurrent) === 0)
    if (ms === null) throw new Error('isCurrent=false did not reach the Pi within 90 s')
    for (const [i, [w]] of sizes.entries()) {
      await pages[i].reload({ waitUntil: 'networkidle' })
      await pages[i].screenshot({ path: join(dir, `till-no-event-${w}.png`), fullPage: true })
    }
  } catch (e) {
    r.fail(`g12) ${e.message}`)
    return false
  } finally {
    await browser.close()
  }
  r.pass(`g12) six till pictures in ${dir}`)
  return true
}

const STEPS = [g1Paired, g2PiStarts, g3Menu, g4Pin, g5OrderOnline, g6Offline, g7NoSignUp, g8Price, g9NothingPrivate, g10StartPage, g11Prints, g12Shots]

/**
 * g) Pair a second ("Pi") copy with the online copy and prove it syncs.
 * `online = { origin, port, cwd, out, cookie, teamId, slug, name?, start, stop }`.
 * Sets `ctx.pi` at once (so a signal handler can clean up) and returns it: `{ piLog, cleanup }`.
 */
export async function checkTwoCopies(ctx, r, online) {
  const dir = mkdtempSync(join(tmpdir(), 'venue-pi-'))
  const s = {
    ctx, r, online: { name: 'Venue Check', ...online }, dir, pin: '2468', pi: null, piLog: '',
    etc: join(dir, 'etc'), deviceFile: join(dir, 'etc/device.env'),
    piDb: join(dir, '.data/db/sqlite.db'), onlineDb: join(online.cwd, '.data/db/sqlite.db')
  }
  let cleaned = false
  s.cleanup = async () => {
    if (cleaned) return
    cleaned = true
    await stopBundle(s.pi)
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
  // Synchronous, for a signal handler that exits right after.
  s.killNow = () => {
    if (s.pi?.exitCode === null) s.pi.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
  ctx.pi = s
  for (const step of STEPS) {
    const ok = await step(s, r).catch((e) => { r.fail(`${step.name}: ${e.message}`); return false })
    if (!ok) break
  }
  return s
}
