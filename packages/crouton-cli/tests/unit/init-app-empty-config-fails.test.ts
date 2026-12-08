import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import consola from 'consola'

// #4950 — `crouton init my-site --site` scaffolds `collections: []`. Outside the monorepo
// runConfig threw (an undeclared @fyit/crouton-core import), and init printed
// "Generate skipped (no collections in config yet)" and dropped the `pnpm db:generate` step.
// This drives the real initApp entry point with an empty config and a throwing generate
// (same mock shape as init-app-generate-fails.test.ts).

const ERROR = 'Cannot find module \'@fyit/crouton-core/shared/utils/fs\''
const state = { migrationsCalled: false }

vi.mock('../../lib/scaffold-app.ts', () => ({
  scaffoldApp: vi.fn(async () => ({ files: [], appDir: 'apps/demo', cf: true }))
}))
vi.mock('../../lib/generate-collection.ts', () => ({
  runConfig: vi.fn(async () => {
    throw new Error(ERROR)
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
  loadCroutonConfig: vi.fn(async () => ({ collections: [] })),
  doctor: vi.fn(async () => ({})),
  printReport: vi.fn()
}))

let root: string
let originalCwd: string
let printed: string[]

beforeEach(() => {
  state.migrationsCalled = false
  printed = []
  originalCwd = process.cwd()
  root = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-init-empty-')))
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

describe('initApp when generate throws on an empty config (#4950)', () => {
  it('T6. prints "Generate failed (0 collections)" with the error, never "no collections", and skips migrations', async () => {
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('demo')
    const out = printed.join('\n')
    expect(out).toContain('Generate failed (0 collections)')
    expect(out).toContain(ERROR)
    expect(out).not.toContain('no collections in config yet')
    expect(out).not.toContain('No collections generated')
    expect(state.migrationsCalled).toBe(false)
    expect(process.cwd()).toBe(root)
  })
})
