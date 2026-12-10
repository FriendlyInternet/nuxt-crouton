import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useFormatCollections } from '../useFormatCollections'
import { useCollectionLabel } from '../useCollectionLabel'

/*
 * One label per collection (#4452): adminNav.label || displayName, translated
 * (falling back to the raw label when the translation is missing), else the
 * name without its layer prefix.
 */
let registry: Record<string, any> = {}
let translate: (k: string) => string = k => k

vi.stubGlobal('useAppConfig', () => ({ croutonCollections: registry }))
vi.stubGlobal('useT', () => ({ t: (k: string) => translate(k) }))
;(globalThis as any).useFormatCollections = useFormatCollections

beforeEach(() => {
  registry = {}
  translate = k => k
})

describe('useCollectionLabel', () => {
  // covers: T1
  it('(1) a plain adminNav.label is shown as-is, whether or not t knows it', () => {
    registry = { shopProducts: { layer: 'shop', adminNav: { label: 'Producten' } } }
    expect(useCollectionLabel().collectionLabel('shopProducts')).toBe('Producten')
    translate = k => `[${k}]`
    expect(useCollectionLabel().collectionLabel('shopProducts')).toBe('Producten')
  })

  // covers: T1
  it('(2) a translation-key label is translated, and falls back to the key when missing', () => {
    registry = { pagesPages: { layer: 'pages', adminNav: { label: 'pages.collections.pages.title' } } }
    translate = k => (k === 'pages.collections.pages.title' ? 'Pages' : k)
    expect(useCollectionLabel().collectionLabel('pagesPages')).toBe('Pages')
    translate = k => `[${k}]`
    expect(useCollectionLabel().collectionLabel('pagesPages')).toBe('pages.collections.pages.title')
  })

  // covers: T1
  it('(3) displayName is used when there is no adminNav.label', () => {
    registry = { catalogProducts: { layer: 'catalog', displayName: 'Products' } }
    expect(useCollectionLabel().collectionLabel('catalogProducts')).toBe('Products')
  })

  // covers: T1
  it('(4) with no label, the name loses its layer prefix (only when a layer matches)', () => {
    registry = { salesEvents: { layer: 'sales' } }
    const { collectionLabel } = useCollectionLabel()
    expect(collectionLabel('salesEvents')).toBe('Events')
    expect(collectionLabel('shopProducts')).toBe('Shop Products')
  })
})
