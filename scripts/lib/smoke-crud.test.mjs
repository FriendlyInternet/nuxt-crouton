import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillPlaceholders, runCrud } from './smoke-crud.mjs'

const ok = json => ({ res: { ok: true, status: 200 }, json })
const bad = status => ({ res: { ok: false, status }, json: null })

/** Fake http recording calls; `routes` maps "METHOD path" → response (or fn). */
function fake(routes) {
  const calls = []
  const http = async (method, path, body, opts = {}) => {
    calls.push({ method, path, body, auth: opts.auth })
    const r = routes[`${method} ${path}`]
    return typeof r === 'function' ? r(body) : (r ?? bad(404))
  }
  return { http, calls }
}

const crud = {
  create: { path: '/api/teams/{teamId}/things', body: { title: 'smoke-{rand}' } },
  update: { path: '/api/teams/{teamId}/things/{id}', body: { title: 'smoke-{rand}-b' } },
  read: { path: '/api/teams/{teamId}/things?ids={id}', expectIncludes: 'smoke-{rand}-b' },
  delete: { path: '/api/teams/{teamId}/things/{id}' }
}
const deps = (http, extra = {}) => ({ http, getTeamId: async () => 't1', rand: 'abc', ...extra })
const happy = {
  'POST /api/teams/t1/things': ok({ id: 'r1' }),
  'PATCH /api/teams/t1/things/r1': ok({ id: 'r1' }),
  'GET /api/teams/t1/things?ids=r1': ok([{ id: 'r1', title: 'smoke-abc-b' }]),
  'DELETE /api/teams/t1/things/r1': ok({})
}

test('fillPlaceholders: replaces in nested strings, leaves unknown ones', () => {
  assert.deepEqual(fillPlaceholders({ a: ['{id}-{rand}'], b: '{nope}' }, { id: 1, rand: 'x' }), { a: ['1-x'], b: '{nope}' })
})

test('runCrud: full create → update → read → delete passes with placeholders resolved', async () => {
  const { http, calls } = fake(happy)
  assert.deepEqual(await runCrud(crud, deps(http)), [])
  assert.deepEqual(calls.map(c => c.method), ['POST', 'PATCH', 'GET', 'DELETE'])
  assert.deepEqual(calls[0].body, { title: 'smoke-abc' })
})

test('runCrud: fails when the read does not show the updated value, and still deletes', async () => {
  const { http, calls } = fake({ ...happy, 'GET /api/teams/t1/things?ids=r1': ok([{ title: 'smoke-abc' }]) })
  const f = await runCrud(crud, deps(http))
  assert.equal(f.length, 1)
  assert.match(f[0], /crud\.read.*missing "smoke-abc-b"/)
  assert.equal(calls.at(-1).method, 'DELETE')
})

test('runCrud: a failing update is reported and cleanup is still attempted', async () => {
  const { http, calls } = fake({ ...happy, 'PATCH /api/teams/t1/things/r1': bad(500) })
  const f = await runCrud(crud, deps(http))
  assert.match(f.join(), /crud\.update: HTTP 500/)
  assert.equal(calls.at(-1).method, 'DELETE')
})

test('runCrud: create failure stops early (nothing to clean up)', async () => {
  const { http, calls } = fake({ 'POST /api/teams/t1/things': bad(404) })
  assert.deepEqual(await runCrud(crud, deps(http)), ['crud.create: HTTP 404'])
  assert.equal(calls.length, 1)
})

test('runCrud: a failed delete is reported', async () => {
  const { http } = fake({ ...happy, 'DELETE /api/teams/t1/things/r1': bad(500) })
  assert.match((await runCrud(crud, deps(http))).join(), /crud\.delete: HTTP 500/)
})

test('runCrud: {teamId} without an active team fails before any request', async () => {
  const { http, calls } = fake(happy)
  const f = await runCrud(crud, deps(http, { getTeamId: async () => undefined }))
  assert.match(f[0], /no active team/)
  assert.equal(calls.length, 0)
})

test('runCrud: readPublic is requested anonymously, read authenticated', async () => {
  const { http, calls } = fake({ ...happy, 'GET /pub/r1': ok({ t: 'x' }) })
  await runCrud({ ...crud, readPublic: { path: '/pub/{id}' } }, deps(http))
  assert.equal(calls.find(c => c.path === '/pub/r1').auth, false)
  assert.equal(calls.find(c => c.path.includes('ids=')).auth, true)
})

test('a failing step carries the first 500 chars of the response body (#2812)', async () => {
  const long = 'x'.repeat(900)
  const { http } = fake({
    ...happy,
    'PATCH /api/teams/t1/things/r1': { res: { ok: false, status: 422 }, json: null, text: `{"message":"bad ${long}"}` }
  })
  const failures = await runCrud(crud, deps(http))
  assert.equal(failures.length, 1)
  assert.match(failures[0], /^crud\.update: HTTP 422 — \{"message":"bad x+/)
  assert.ok(failures[0].length < 560)
})

// ── #3977: named blocks + the refuseIf guard ──

// covers: T1
test('a named block prefixes its failures with crud(<name>)', async () => {
  const { http } = fake({ 'POST /api/teams/t1/things': bad(500) })
  const f = await runCrud({ ...crud, name: 'booking' }, deps(http))
  assert.equal(f.length, 1)
  assert.ok(f[0].startsWith('crud(booking).create: HTTP 500'), f[0])

  const { http: http2 } = fake({ ...happy, 'DELETE /api/teams/t1/things/r1': bad(500) })
  const f2 = await runCrud({ ...crud, name: 'booking' }, deps(http2))
  assert.equal(f2.length, 1)
  assert.ok(f2[0].startsWith('crud(booking).delete: '), f2[0])
})

const booking = {
  name: 'booking',
  refuseIf: { path: '/api/teams/{teamId}/bookings-emailtemplates', find: { triggerType: 'booking_created', isActive: true } },
  create: { path: '/api/crouton-bookings/teams/{teamId}/customer-bookings-batch', body: { bookings: [{ id: 'smoke-{rand}', locationId: 'loc1' }] } },
  idFrom: 'bookings.0.id',
  read: { path: '/api/teams/{teamId}/bookings-bookings?ids={id}', expectIncludes: '{id}' },
  delete: { path: '/api/teams/{teamId}/bookings-bookings/{id}' }
}
const bookingRoutes = guard => ({
  'GET /api/teams/t1/bookings-emailtemplates': guard,
  'POST /api/crouton-bookings/teams/t1/customer-bookings-batch': ok({ success: true, bookings: [{ id: 'b1' }] }),
  'GET /api/teams/t1/bookings-bookings?ids=b1': ok([{ id: 'b1' }]),
  'DELETE /api/teams/t1/bookings-bookings/b1': ok({ success: true })
})

// covers: T2
test('refuseIf blocks the POST on a matching row, a non-OK answer, or a non-list', async () => {
  const cases = [
    [ok([{ triggerType: 'booking_created', isActive: true }]), /has a matching row — refusing to create/],
    [bad(500), /HTTP 500/],
    [ok({ rows: [] }), /response is not a list/]
  ]
  for (const [guard, re] of cases) {
    const { http, calls } = fake(bookingRoutes(guard))
    const f = await runCrud(booking, deps(http))
    assert.equal(f.length, 1)
    assert.ok(f[0].startsWith('crud(booking).refuseIf'), f[0])
    assert.match(f[0], re)
    assert.equal(calls.filter(c => c.method === 'POST').length, 0)
  }
})

// covers: T3
test('refuseIf lets the POST through when clear: guard GET → POST → read → DELETE', async () => {
  for (const guard of [ok([]), ok([{ triggerType: 'booking_created', isActive: false }])]) {
    const { http, calls } = fake(bookingRoutes(guard))
    assert.deepEqual(await runCrud(booking, deps(http)), [])
    assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), [
      'GET /api/teams/t1/bookings-emailtemplates',
      'POST /api/crouton-bookings/teams/t1/customer-bookings-batch',
      'GET /api/teams/t1/bookings-bookings?ids=b1',
      'DELETE /api/teams/t1/bookings-bookings/b1'
    ])
    assert.equal(calls[0].auth, true)
  }
})
