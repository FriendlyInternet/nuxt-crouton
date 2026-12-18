import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mocked: the real CLI is covered end-to-end by crouton-cli's
// tests/integration/commands.test.ts (rollback --force / non-TTY abort).
vi.mock('../src/utils/cli.js', () => ({
  runCli: vi.fn(async () => ({ success: true, output: '' }))
}))

import { runCli } from '../src/utils/cli.js'
import { handleRollback } from '../src/tools/rollback.js'

const mockedRunCli = vi.mocked(runCli)

describe('handleRollback', () => {
  beforeEach(() => {
    mockedRunCli.mockClear()
  })

  // covers: T4
  it('passes --force and not --dry-run when dryRun is false', async () => {
    await handleRollback({ layer: 'shop', collection: 'products', dryRun: false })

    const args = mockedRunCli.mock.calls[0]![0] as string[]
    expect(args).toContain('--force')
    expect(args).not.toContain('--dry-run')
  })

  // covers: T4
  it('passes --dry-run and not --force when dryRun is omitted', async () => {
    await handleRollback({ layer: 'shop', collection: 'products' })

    const args = mockedRunCli.mock.calls[0]![0] as string[]
    expect(args).toContain('--dry-run')
    expect(args).not.toContain('--force')
  })
})
