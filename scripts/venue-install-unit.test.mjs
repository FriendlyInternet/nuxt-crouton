// The venue installer's systemd unit switches cloud sync on once paired and
// makes sign-up invite-only (#5900), and sends a signed-out visitor to the
// till screen (#5964). Runs the real install.sh in --dry-run,
// which prints the unit it would write.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const INSTALL = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'kassa', 'deploy', 'install.sh')

function dryRun(deviceEnv, extraArgs = []) {
  const dir = mkdtempSync(join(tmpdir(), 'venue-unit-'))
  try {
    if (deviceEnv != null) writeFileSync(join(dir, 'device.env'), deviceEnv)
    const res = spawnSync('bash', [INSTALL, '--dry-run', '--skip-claim', '--release', 'venue-test', ...extraArgs], {
      env: { ...process.env, FANFARE_ETC_DIR: dir, FANFARE_API_URL: '' },
      encoding: 'utf8',
    })
    return { ...res, dir }
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const envLines = out => out.split('\n').filter(l => l.startsWith('Environment='))

test('dry run prints the unit; unpaired: only invite-only sign-up', () => {
  const r = dryRun(null)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /would write \/etc\/systemd\/system\/fanfare\.service:\n\[Unit\]/)
  assert.match(r.stdout, new RegExp(`EnvironmentFile=-${r.dir}/device.env`))
  assert.deepEqual(envLines(r.stdout), [
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_SIGNUP=invite',
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED=/',
  ])
})

test('paired: sync URL comes from device.env, not --api-url, trailing slash stripped', () => {
  const r = dryRun('FANFARE_DEVICE_ID=d1\nFANFARE_API_URL=https://cloud.example/\n', ['--api-url', 'https://other.example'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(envLines(r.stdout), [
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_SIGNUP=invite',
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED=/',
    'Environment=CROUTON_SALES_CLOUD_SYNC=1',
    'Environment=CROUTON_SALES_CLOUD_SYNC_URL=https://cloud.example/api/crouton-sales/sync/ingest',
  ])
})

test('device.env without FANFARE_API_URL: exit 0, a warning, no sync lines', () => {
  const r = dryRun('FANFARE_DEVICE_ID=d1\n')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stderr, /WARN: device\.env has no FANFARE_API_URL/)
  assert.deepEqual(envLines(r.stdout), [
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_SIGNUP=invite',
    'Environment=NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED=/',
  ])
  assert.match(r.stdout, /then: systemctl enable --now fanfare/)
})
