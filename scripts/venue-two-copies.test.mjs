// T1 (#5905): the Pi copy's env is built the installer's way — from the unit
// `install.sh --dry-run` prints plus a device.env with exactly the installer's keys.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  cleanEnv,
  deviceEnvText,
  installerDeviceEnvKeys,
  parseEnvFile,
  parseUnitEnvironment,
  piEnv,
  startPageProblems
} from './lib/venue-two-copies.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const INSTALL_SH = readFileSync(join(ROOT, 'apps/kassa/deploy/install.sh'), 'utf8')

test('parseUnitEnvironment reads only Environment= lines and keeps a value containing =', () => {
  const unit = [
    '[Service]',
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_SIGNUP=invite',
    'Environment=CROUTON_SALES_CLOUD_SYNC_URL=http://x/api?a=b',
    'EnvironmentFile=/etc/fanfare/fanfare.env',
    'EnvironmentFile=-/etc/fanfare/device.env',
    '# Environment=COMMENTED=1',
    'ExecStart=/usr/bin/node index.mjs'
  ].join('\n')
  assert.deepEqual(parseUnitEnvironment(unit), {
    NUXT_PUBLIC_CROUTON_AUTH_SIGNUP: 'invite',
    CROUTON_SALES_CLOUD_SYNC_URL: 'http://x/api?a=b'
  })
})

test('parseEnvFile skips blank and # lines, and the last value wins', () => {
  assert.deepEqual(parseEnvFile('# head\n\nA=1\nB=x=y\nA=2\n  # indented comment\n'), { A: '2', B: 'x=y' })
})

test('deviceEnvText writes exactly the keys install.sh writes, in its order', () => {
  const installer = installerDeviceEnvKeys(INSTALL_SH)
  assert.ok(installer.length >= 8, `found only ${installer.length} keys in install.sh's device.env block`)
  const text = deviceEnvText({ deviceId: 'd', orgId: 'o', eventId: 'e', token: 't', deviceSecret: 's' }, 'http://online')
  assert.deepEqual(Object.keys(parseEnvFile(text)), installer)
  assert.equal(parseEnvFile(text).FANFARE_API_URL, 'http://online')
  assert.equal(parseEnvFile(text).CROUTON_SALES_DEVICE_SECRET, 's')
})

test('cleanEnv drops every CROUTON_SALES_*, FANFARE_* and the sign-up switch', () => {
  const base = {
    PATH: '/bin',
    CROUTON_SALES_CLOUD_SYNC: '1',
    CROUTON_SALES_DEVICE_ID: 'd',
    FANFARE_API_URL: 'x',
    NUXT_PUBLIC_CROUTON_AUTH_SIGNUP: 'invite',
    NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED: '/',
    NUXT_PUBLIC_OTHER: 'keep'
  }
  assert.deepEqual(cleanEnv(base), { PATH: '/bin', NUXT_PUBLIC_OTHER: 'keep' })
})

// T2 (#5964): the start-page rules g10 checks on the two running copies.
const good = () => ({
  slug: 'venue',
  pi: {
    root: { status: 200, location: '' },
    till: { status: 200, json: { teamSlug: 'venue', eventSlug: 'two-copies' } },
    admin: { status: 302, location: '/?redirect=/admin/venue/sales/events' }
  },
  online: {
    root: { status: 302, location: '/auth/login' },
    till: { status: 404, json: null }
  }
})

test('startPageProblems: good answers give no problem', () => {
  assert.deepEqual(startPageProblems(good()), [])
})

const oneProblem = (name, change) => test(`startPageProblems: ${name} is exactly one problem`, () => {
  const a = good()
  change(a)
  const problems = startPageProblems(a)
  assert.equal(problems.length, 1, problems.join('; '))
})

oneProblem('Pi / redirecting to the account login', (a) => { a.pi.root = { status: 302, location: '/auth/login' } })
oneProblem('a till answer with an extra key', (a) => { a.pi.till.json = { ...a.pi.till.json, deviceId: 'd' } })
oneProblem('a wrong eventSlug', (a) => { a.pi.till.json = { teamSlug: 'venue', eventSlug: 'other' } })
oneProblem('Pi admin going to the account login', (a) => { a.pi.admin.location = '/auth/login?redirect=/admin/venue/sales/events' })
oneProblem('online / answering 200', (a) => { a.online.root = { status: 200, location: '' } })
oneProblem('online till answering 200', (a) => { a.online.till = { status: 200, json: { teamSlug: null, eventSlug: null } } })

test('piEnv: clean base, port and origin, then the unit, then device.env wins', () => {
  const env = piEnv({
    base: { PATH: '/bin', FANFARE_DEVICE_ID: 'leaked' },
    port: 4321,
    origin: 'http://127.0.0.1:4321',
    unit: { CROUTON_SALES_CLOUD_SYNC: '1', FANFARE_API_URL: 'from-unit' },
    device: { FANFARE_API_URL: 'from-device', CROUTON_SALES_DEVICE_ID: 'dev' }
  })
  assert.equal(env.PATH, '/bin')
  assert.equal(env.NITRO_PORT, '4321')
  assert.equal(env.NITRO_HOST, '127.0.0.1')
  assert.equal(env.BETTER_AUTH_URL, 'http://127.0.0.1:4321')
  assert.equal(env.CROUTON_SALES_CLOUD_SYNC, '1')
  assert.equal(env.FANFARE_API_URL, 'from-device')
  assert.equal(env.CROUTON_SALES_DEVICE_ID, 'dev')
  assert.equal(env.FANFARE_DEVICE_ID, undefined)
})
