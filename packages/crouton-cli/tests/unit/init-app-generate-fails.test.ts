import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import consola from 'consola'

// #4377 — `crouton init` with a config that HAS collections, where generate throws,
// used to print "Generate skipped (no collections in config yet)". This drives the
// real initApp entry point and checks the printed step-2/3 lines say "failed".
//
// #4950 — `crouton init my-site --site` scaffolds `collections: []`. Outside the monorepo
// runConfig threw (an undeclared @fyit/crouton-core import), and init printed
// "Generate skipped (no collections in config yet)" and dropped the `pnpm db:generate` step.
// The second describe drives the same entry point with an empty config.

const THREE = [{ name: 'a' }, { name: 'b' }, { name: 'c' }]
const state: { migrationsCalled: boolean, collections: Array<{ name: string }>, error: string } = {
  migrationsCalled: false,
  collections: THREE,
  error: 'boom: schema not found'
}

vi.mock('../../lib/scaffold-app.ts', () => ({
  scaffoldApp: vi.fn(async () => ({ files: [], appDir: 'apps/demo', cf: true }))
}))
vi.mock('../../lib/generate-collection.ts', () => ({
  runConfig: vi.fn(async () => {
    throw new Error(state.error)
  })
}))
vi.mock('../../lib/utils/generate-migrations.ts', () => ({
  generateMigrations: vi.fn(async () => {
    state.migrationsCalled = true
    return { generated: true }
  }),
  manualMigrationSteps: () => []
}))
vi.mock('../../lib/doctor.ts', () => ({
  loadCroutonConfig: vi.fn(async () => ({ collections: state.collections })),
  doctor: vi.fn(async () => ({})),
  printReport: vi.fn()
}))

let root: string
let originalCwd: string
let printed: string[]

beforeEach(() => {
  state.migrationsCalled = false
  state.collections = THREE
  state.error = 'boom: schema not found'
  printed = []
  originalCwd = process.cwd()
  root = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-init-fail-')))
  mkdirSync(join(root, 'apps/demo'), { recursive: true })
  writeFileSync(join(root, 'apps/demo/crouton.config.js'), 'export default { collections: [] }\n')
  process.chdir(root)
  const record = (...args: unknown[]) => { printed.push(args.map(String).join(' ')) }
  vi.spyOn(console, 'log').mockImplementation(record)
  for (const level of ['warn', 'success', 'start', 'info', 'error'] as const) {
    vi.spyOn(consola, level).mockImplementation(record as never)
  }
})

afterEach(() => {
  process.chdir(originalCwd)
  rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('initApp when generate fails on a config with collections (#4377)', () => {
  it('prints "Generate failed" with the count and error, never "no collections"', async () => {
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('demo')
    const out = printed.join('\n')
    expect(out).toContain('Step 2/4 — Generate failed (3 collections): boom: schema not found')
    expect(out).toContain('Step 3/4 — Generate failed — skipping migrations')
    expect(out).not.toContain('no collections in config yet')
    expect(out).not.toContain('No collections generated')
    expect(out).not.toContain('Collections generated')
  })

  it('skips migrations and restores the caller\'s cwd', async () => {
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('demo')
    expect(state.migrationsCalled).toBe(false)
    expect(process.cwd()).toBe(root)
  })
})

describe('initApp when generate throws on an empty config (#4950)', () => {
  it('T6. prints "Generate failed (0 collections)" with the error, never "no collections", and skips migrations', async () => {
    state.collections = []
    state.error = 'Cannot find module \'@fyit/crouton-core/shared/utils/fs\''
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('demo')
    const out = printed.join('\n')
    expect(out).toContain('Generate failed (0 collections)')
    expect(out).toContain('Cannot find module \'@fyit/crouton-core/shared/utils/fs\'')
    expect(out).not.toContain('no collections in config yet')
    expect(out).not.toContain('No collections generated')
    expect(state.migrationsCalled).toBe(false)
  })
})
