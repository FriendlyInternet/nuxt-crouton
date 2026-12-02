/**
 * #4447 — `crouton generate` must accept a sibling the app already generated as a `refTarget`.
 *
 * The accepted-name set used to come only from the config's `targets` plus package-owned
 * collections (#2311). `crouton generate` passes no config, so in an app extending a
 * collection-owning package every app-generated sibling was refused. These pin the set and
 * layer map once collections found on disk (folder name → layer) are a third source.
 */
import { describe, it, expect } from 'vitest'
import { buildKnownRefTargets, buildCollectionLayerMap } from '../../lib/generate-collection.ts'
import type { OwnedRefTarget } from '../../lib/utils/owned-collections.ts'

const owned = new Map<string, OwnedRefTarget>([
  ['assets', { layer: 'assets', packageName: '@fyit/crouton-assets', importPath: '@fyit/crouton-assets/collections/assets/server/database/schema' }]
])

describe('buildKnownRefTargets with collections on disk (#4447)', () => {
  it('accepts a generated folder by its folder name, not its singular (case 2)', () => {
    const names = buildKnownRefTargets(null, owned, new Map([['locations', 'shop']]))
    expect(names.has('locations')).toBe(true)
    expect(names.has('location')).toBe(false)
  })

  it('does not accept a collection that exists nowhere (case 3)', () => {
    const names = buildKnownRefTargets(null, owned, new Map([['locations', 'shop']]))
    expect(names.has('nonexistent')).toBe(false)
  })

  it('still accepts a config target not on disk, in both spellings (case 4, #1957)', () => {
    const config = { targets: [{ layer: 'shop', collections: ['location'] }] }
    const names = buildKnownRefTargets(config, undefined, new Map())
    expect(names.has('location')).toBe(true)
    expect(names.has('locations')).toBe(true)
  })

  it('still accepts a package-owned collection (case 5, #2311)', () => {
    const names = buildKnownRefTargets(null, owned, new Map([['series', 'course']]))
    expect(names.has('assets')).toBe(true)
    expect(names.has('asset')).toBe(true)
  })

  it('a disk-only set is non-empty and refuses a typo (case 6)', () => {
    const names = buildKnownRefTargets(null, undefined, new Map([['series', 'course']]))
    expect(names.size).toBeGreaterThan(0)
    expect(names.has('series')).toBe(true)
    expect(names.has('seriez')).toBe(false)
  })

  it('is empty when nothing is known at all (case 7 precondition)', () => {
    expect(buildKnownRefTargets(null, new Map(), new Map()).size).toBe(0)
  })
})

describe('buildCollectionLayerMap with collections on disk (#4447)', () => {
  it('adds disk entries and orders config targets > disk > owned', () => {
    const config = { targets: [{ layer: 'cfg', collections: ['series'] }] }
    const disk = new Map([['series', 'course'], ['lessons', 'course'], ['assets', 'media']])
    const map = buildCollectionLayerMap(config, owned, disk)
    expect(map.get('series')).toBe('cfg')
    expect(map.get('lessons')).toBe('course')
    expect(map.get('assets')).toBe('media')
  })

  it('falls back to owned when neither config nor disk has the name', () => {
    const map = buildCollectionLayerMap(null, owned, new Map([['series', 'course']]))
    expect(map.get('assets')).toBe('assets')
    expect(map.get('series')).toBe('course')
  })
})
