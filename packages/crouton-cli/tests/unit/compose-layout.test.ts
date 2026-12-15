import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { layoutCollectionsFromConfig, registryKeyFor, writeDefaultLayout } from '../../lib/compose-layout.ts'

const tmpDirs: string[] = []
function makeDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'crouton-layout-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('registryKeyFor', () => {
  it('matches the generated composable/config key (layerCamel + PascalPlural)', () => {
    expect(registryKeyFor('bookings', 'booking')).toBe('bookingsBookings')
    expect(registryKeyFor('shop', 'category')).toBe('shopCategories')
    expect(registryKeyFor('my-layer', 'item')).toBe('myLayerItems')
  })
})

describe('writeDefaultLayout', () => {
  it('composes calendar-primary when the bookings package is in play', async () => {
    const dir = makeDir()
    const r = await writeDefaultLayout({
      cwd: dir,
      packages: ['crouton-layout', 'crouton-bookings'],
      allCollections: [{ name: 'booking', layer: 'bookings' }],
    })
    expect(r.written).toBe(true)
    expect(r.pattern).toBe('calendar-primary')
    expect(r.viable).toBe(true)

    const file = join(dir, 'crouton.layout.json')
    expect(existsSync(file)).toBe(true)
    const payload = JSON.parse(readFileSync(file, 'utf8'))
    expect(payload.id).toBe('default')
    expect(payload.tree.renderer).toBe('panes')
    // The calendar block is placed and data-binding config is present somewhere in the tree.
    const json = JSON.stringify(payload.tree)
    expect(json).toContain('bookings-calendar')
    expect(json).toContain('bookingsBookings')
  })

  it('composes master-detail for a plain collection (no bookings)', async () => {
    const dir = makeDir()
    const r = await writeDefaultLayout({
      cwd: dir,
      packages: ['crouton-layout'],
      allCollections: [{ name: 'item', layer: 'main' }],
    })
    expect(r.pattern).toBe('master-detail')
    expect(r.viable).toBe(true)
    const payload = JSON.parse(readFileSync(join(dir, 'crouton.layout.json'), 'utf8'))
    const json = JSON.stringify(payload.tree)
    expect(json).toContain('collection-list')
    expect(json).toContain('entity-form')
    expect(json).toContain('mainItems')
  })

  it('does not write on dry-run and skips when there are no collections', async () => {
    const dir = makeDir()
    const dry = await writeDefaultLayout({ cwd: dir, packages: ['crouton-layout'], allCollections: [{ name: 'item', layer: 'main' }], dryRun: true })
    expect(dry.written).toBe(false)
    expect(dry.pattern).toBe('master-detail')
    expect(existsSync(join(dir, 'crouton.layout.json'))).toBe(false)

    const none = await writeDefaultLayout({ cwd: dir, packages: ['crouton-layout'], allCollections: [] })
    expect(none.written).toBe(false)
    expect(none.reason).toBe('no-collections')
  })

  it('skips when the app does not extend crouton-layout', async () => {
    const dir = makeDir()
    const r = await writeDefaultLayout({ cwd: dir, packages: ['crouton-bookings'], allCollections: [{ name: 'item', layer: 'main' }] })
    expect(r.written).toBe(false)
    expect(r.reason).toBe('layout not enabled')
    expect(existsSync(join(dir, 'crouton.layout.json'))).toBe(false)
  })

  it('skips when packages is omitted', async () => {
    const dir = makeDir()
    const r = await writeDefaultLayout({ cwd: dir, allCollections: [{ name: 'item', layer: 'main' }] })
    expect(r.reason).toBe('layout not enabled')
    expect(existsSync(join(dir, 'crouton.layout.json'))).toBe(false)
  })
})

// #5104 — `config --only X` must lay out every configured collection, not just X.
describe('layoutCollectionsFromConfig', () => {
  const base = () => ({
    collections: [
      { name: 'clients', fieldsFile: './schema.json' },
      { name: 'projects', fieldsFile: './schema.json' },
      { name: 'invoices', fieldsFile: './schema.json' },
    ] as Array<{ name: string; fieldsFile?: string }>,
    targets: [{ layer: 'shop', collections: ['clients', 'projects', 'invoices'] }],
  })

  it('returns every target collection in config order, ignoring --only', () => {
    const config: Record<string, any> = { ...base(), _onlyCollection: 'invoices' }
    expect(layoutCollectionsFromConfig(config)).toEqual([
      { name: 'clients', layer: 'shop' },
      { name: 'projects', layer: 'shop' },
      { name: 'invoices', layer: 'shop' },
    ])
  })

  it('skips a collection with no fieldsFile (never generated)', () => {
    const config = base()
    config.collections[1] = { name: 'projects' }
    expect(layoutCollectionsFromConfig(config).map(c => c.name)).toEqual(['clients', 'invoices'])
  })

  it('removes duplicate layer/name entries but keeps the same name in another layer', () => {
    const config = base()
    config.targets = [
      { layer: 'shop', collections: ['clients', 'clients'] },
      { layer: 'crm', collections: ['clients'] },
      { layer: 'shop', collections: ['clients'] },
    ]
    expect(layoutCollectionsFromConfig(config)).toEqual([
      { name: 'clients', layer: 'shop' },
      { name: 'clients', layer: 'crm' },
    ])
  })

  it('returns [] when targets or collections are missing', () => {
    expect(layoutCollectionsFromConfig({})).toEqual([])
    expect(layoutCollectionsFromConfig({ collections: base().collections })).toEqual([])
    expect(layoutCollectionsFromConfig({ targets: base().targets })).toEqual([])
  })
})
