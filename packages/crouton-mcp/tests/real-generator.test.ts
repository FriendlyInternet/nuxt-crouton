import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, symlink, rm, readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { handleGenerateCollection } from '../src/tools/generate.js'
import { handleDryRun } from '../src/tools/dry-run.js'
import { handleRollback } from '../src/tools/rollback.js'

// No mocks: every case runs the real crouton generator in a throwaway app.
// process.chdir needs vitest's default `forks` pool — do not switch to threads.
const packagesDir = resolve(import.meta.dirname, '..', '..')
const coreDir = join(packagesDir, 'crouton-core')
const cliDir = join(packagesDir, 'crouton-cli')

const nameSchema = { name: { type: 'string' } }

let app: string
let oldCwd: string

beforeEach(async () => {
  oldCwd = process.cwd()
  app = await mkdtemp(join(tmpdir(), 'mcp-real-'))
  await writeFile(join(app, 'package.json'), JSON.stringify({ name: 't', type: 'module' }))
  await writeFile(join(app, 'nuxt.config.ts'), `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`)
  await mkdir(join(app, 'node_modules', '@fyit'), { recursive: true })
  await mkdir(join(app, 'node_modules', '.bin'), { recursive: true })
  await symlink(coreDir, join(app, 'node_modules', '@fyit', 'crouton-core'), 'dir')
  await symlink(cliDir, join(app, 'node_modules', '@fyit', 'crouton-cli'), 'dir')
  // Link the raw bin script, not pnpm's shim: the shim uses relative paths.
  await symlink(join(cliDir, 'bin', 'crouton-generate.js'), join(app, 'node_modules', '.bin', 'crouton-generate'))
  process.chdir(app)
})

afterEach(async () => {
  process.chdir(oldCwd)
  await rm(app, { recursive: true, force: true })
})

const collectionDir = () => join(app, 'layers', 'shop', 'collections', 'products')

async function readSchemaTs(): Promise<string> {
  return readFile(join(collectionDir(), 'server', 'database', 'schema.ts'), 'utf-8')
}

async function generateProducts() {
  const result = await handleGenerateCollection({
    layer: 'shop',
    collection: 'product',
    schema: nameSchema,
    options: { noDb: true }
  })
  expect(result.error).toBeUndefined()
  expect(result.success).toBe(true)
  return result
}

describe('generate_collection (real generator)', () => {
  // covers: T1
  it('T1 — noDb succeeds and generatedPath is a real folder containing types.ts', async () => {
    const result = await generateProducts()
    expect(result.generatedPath).toBe('layers/shop/collections/products/')
    expect(existsSync(join(app, result.generatedPath!, 'types.ts'))).toBe(true)
  }, 60_000)

  // covers: T2
  it('T2 — noDb is passed on: success and no DATABASE SETUP in the output', async () => {
    const result = await generateProducts()
    expect(result.output).not.toContain('DATABASE SETUP')
  }, 60_000)

  // covers: T3
  it('T3 — noTranslations is passed on: schema.ts has no translations column', async () => {
    const result = await handleGenerateCollection({
      layer: 'shop',
      collection: 'product',
      schema: { title: { type: 'string', meta: { translatable: true } } },
      options: { noDb: true, noTranslations: true }
    })
    expect(result.error).toBeUndefined()
    expect(result.success).toBe(true)
    expect(await readSchemaTs()).not.toContain('translations')
  }, 60_000)

  // covers: T4
  it('T4 — hierarchy is passed on: schema.ts has parentId', async () => {
    const result = await handleGenerateCollection({
      layer: 'shop',
      collection: 'product',
      schema: nameSchema,
      options: { noDb: true, hierarchy: true }
    })
    expect(result.error).toBeUndefined()
    expect(result.success).toBe(true)
    expect(await readSchemaTs()).toContain('parentId')
  }, 60_000)

  // covers: T5
  it('T5 — dryRun succeeds, writes no layers folder and reports no generatedPath', async () => {
    const result = await handleGenerateCollection({
      layer: 'shop',
      collection: 'product',
      schema: nameSchema,
      options: { dryRun: true }
    })
    expect(result.error).toBeUndefined()
    expect(result.success).toBe(true)
    expect(result.dryRun).toBe(true)
    expect(result.generatedPath).toBeUndefined()
    expect(existsSync(join(app, 'layers'))).toBe(false)
  }, 60_000)

  // covers: T9
  it('T9 — a shell-looking layer name runs no shell command', async () => {
    await handleGenerateCollection({
      layer: 'shop; touch marker;',
      collection: 'product',
      schema: nameSchema,
      options: { noDb: true }
    })
    expect(existsSync(join(app, 'marker'))).toBe(false)
  }, 60_000)
})

describe('dry_run (real generator)', () => {
  // covers: T6
  it('T6 — files lists the paths, without notes, steps or hierarchy lines', async () => {
    const result = await handleDryRun({
      layer: 'shop',
      collection: 'products',
      schema: JSON.stringify(nameSchema)
    })
    expect(result.error).toBeUndefined()
    expect(result.success).toBe(true)
    const files = result.files ?? []
    expect(files.some(f => f.endsWith('shop/collections/products/types.ts'))).toBe(true)
    expect(files).toContain('layers/shop/nuxt.config.ts')
    expect(files.some(f => f.startsWith('Would'))).toBe(false)
    expect(files.some(f => f.includes('Database fields'))).toBe(false)
    expect(existsSync(join(app, 'layers'))).toBe(false)
  }, 60_000)
})

describe('rollback (real generator)', () => {
  // covers: T7
  it('T7 — dry run names the folder and layer config and keeps it; dryRun:false removes it', async () => {
    await generateProducts()
    expect(existsSync(collectionDir())).toBe(true)

    const preview = await handleRollback({ layer: 'shop', collection: 'products' })
    expect(preview.error).toBeUndefined()
    expect(preview.success).toBe(true)
    const previewItems = preview.removedFiles ?? []
    expect(previewItems.some(l => l.includes('shop/collections/products'))).toBe(true)
    expect(previewItems.some(l => l.includes('layer config') || l.includes('nuxt.config'))).toBe(true)
    expect(existsSync(collectionDir())).toBe(true)

    const real = await handleRollback({ layer: 'shop', collection: 'products', dryRun: false })
    expect(real.error).toBeUndefined()
    expect(real.success).toBe(true)
    expect((real.removedFiles ?? []).some(l => l.includes('shop/collections/products'))).toBe(true)
    expect(existsSync(collectionDir())).toBe(false)
  }, 60_000)

  // covers: T8
  it('T8 — rollback of a missing collection fails with Collection not found', async () => {
    const result = await handleRollback({ layer: 'shop', collection: 'nope', dryRun: false })
    expect(result.success).toBe(false)
    expect(`${result.message} ${result.error ?? ''}`).toContain('Collection not found')
  }, 60_000)
})

describe('guard', () => {
  // covers: T10
  it('T10 — every tool that runs the CLI is exercised in this file', async () => {
    const toolsDir = resolve(import.meta.dirname, '..', 'src', 'tools')
    const ownSource = await readFile(join(import.meta.dirname, 'real-generator.test.ts'), 'utf-8')
    const tsFiles = (await readdir(toolsDir)).filter(file => file.endsWith('.ts'))
    const sources = await Promise.all(tsFiles.map(file => readFile(join(toolsDir, file), 'utf-8')))
    const runners = tsFiles.filter((_, i) => /\b(runCli|execCrouton)\b/.test(sources[i]!))
    const uncovered = runners.filter(file => !ownSource.includes(`../src/tools/${file.replace(/\.ts$/, '.js')}`))
    expect(runners.length).toBeGreaterThan(0)
    expect(uncovered).toEqual([])
  })
})
