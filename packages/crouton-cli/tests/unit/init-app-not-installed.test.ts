import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import consola from 'consola'

// #5536 — `crouton init` on a folder with a ready crouton.config.js generates before
// anything is installed. Generation now refuses without crouton-core's field types,
// so the printed next steps must say to generate again after the install (and
// before the migrations), and the summary must not say the app is ready.
// Only scaffold and doctor are mocked; generation is the real runConfig.

vi.mock('../../lib/scaffold-app.ts', () => ({
  scaffoldApp: vi.fn(async () => ({ files: [], appDir: 'apps/demo', cf: true }))
}))
vi.mock('../../lib/doctor.ts', () => ({
  loadCroutonConfig: vi.fn(async () => ({ collections: [{ name: 'goods' }] })),
  doctor: vi.fn(async () => ({})),
  printReport: vi.fn()
}))

const CONFIG = `export default {
  collections: [{ name: 'goods', fieldsFile: './goods.json' }],
  dialect: 'sqlite',
  flags: { noDb: true },
  targets: [{ layer: 'shop', collections: ['goods'] }]
}
`

describe('initApp before anything is installed (#5536)', () => {
  let root: string
  let originalCwd: string
  let printed: string[]

  beforeEach(() => {
    printed = []
    originalCwd = process.cwd()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-init-not-installed-')))
    mkdirSync(join(root, 'apps/demo'), { recursive: true })
    writeFileSync(join(root, 'apps/demo/crouton.config.js'), CONFIG)
    writeFileSync(join(root, 'apps/demo/goods.json'), JSON.stringify({ qty: { type: 'number' } }))
    process.chdir(root)
    const record = (...args: unknown[]) => { printed.push(args.map(String).join(' ')) }
    vi.spyOn(console, 'log').mockImplementation(record)
    vi.spyOn(console, 'error').mockImplementation(record)
    vi.spyOn(console, 'warn').mockImplementation(record)
    for (const level of ['warn', 'success', 'start', 'info', 'error', 'log'] as const) {
      vi.spyOn(consola, level).mockImplementation(record as never)
    }
  })

  afterEach(() => {
    process.chdir(originalCwd)
    rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('T5: prints `npx crouton config` after the install and before the migrations, never "is ready"', async () => {
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('demo')
    const out = printed.join('\n')
    expect(out).toContain('Generate failed (1 collections): No field types found')
    expect(out).not.toContain('is ready')

    const steps = out.slice(out.indexOf('Next steps:'))
    const install = steps.indexOf('pnpm install')
    const generate = steps.indexOf('npx crouton config')
    const migrate = steps.indexOf('pnpm db:generate')
    expect(install).toBeGreaterThan(-1)
    expect(generate).toBeGreaterThan(install)
    expect(migrate).toBeGreaterThan(generate)
  })
})
