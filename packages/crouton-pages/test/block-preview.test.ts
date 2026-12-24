/**
 * #5686 — one registered layout block by itself at `/admin/[team]/block-preview/[blockId]`.
 *
 * T1–T4 call the real `buildBlockPreviewPage` the route uses, and pass its layout through
 * crouton-core's real `sanitizeLayoutTree` (the gate `PaneBlock.vue` applies). The package's
 * vitest config stubs every .vue file, so T5 reads the route's source for the rule, as
 * restore-version-modal.test.ts does.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { buildBlockPreviewPage } from '../app/utils/block-preview'
import { detectContentFormat } from '../app/utils/content-detector'
import { sanitizeLayoutTree } from '../../crouton-core/app/utils/layout-tree'

const registry: Record<string, unknown> = { 'bookings-map': { id: 'bookings-map', name: 'Map' } }

function docOf(page: Record<string, unknown> | null) {
  expect(page).not.toBeNull()
  return JSON.parse(String(page!.content)) as { type: string, content: Array<{ type: string, attrs: Record<string, any> }> }
}

describe('buildBlockPreviewPage (#5686)', () => {
  // covers: T1
  it('a known id gives a doc with one paneBlock at 480 px showing that block as a leaf', () => {
    const doc = docOf(buildBlockPreviewPage('bookings-map', registry))
    expect(doc.type).toBe('doc')
    expect(doc.content).toHaveLength(1)
    expect(doc.content[0]!.type).toBe('paneBlock')
    expect(doc.content[0]!.attrs.height).toBe(480)
    expect(doc.content[0]!.attrs.layout.root).toEqual({ type: 'leaf', blockId: 'bookings-map' })
  })

  // covers: T2
  it('its layout passes sanitizeLayoutTree unchanged', () => {
    const layout = docOf(buildBlockPreviewPage('bookings-map', registry)).content[0]!.attrs.layout
    expect(sanitizeLayoutTree(layout)).toEqual(layout)
  })

  // covers: T3
  it.each(['nope', '', 'constructor', '__proto__', 'a/b'])('%j is not a registered block → null', (id) => {
    expect(buildBlockPreviewPage(id, registry)).toBeNull()
  })

  // covers: T4
  it('the page is only id, pageType, status and content, and the content reads as blocks', () => {
    const page = buildBlockPreviewPage('bookings-map', registry)!
    expect(Object.keys(page).sort()).toEqual(['content', 'id', 'pageType', 'status'])
    expect(detectContentFormat(page.content)).toBe('blocks')
  })
})

describe('block-preview route (#5686)', () => {
  const src = readFileSync(resolve(__dirname, '../app/pages/admin/[team]/block-preview/[blockId].vue'), 'utf8')

  // covers: T5
  it('is guarded by pages:edit, renders through CroutonPagesRenderer and fetches nothing', () => {
    expect(src).toContain(`middleware: ['auth', 'can']`)
    expect(src).toContain(`can: 'pages:edit'`)
    expect(src).toContain('CroutonPagesRenderer')
    for (const banned of ['$fetch', 'useFetch', 'useAsyncData', 'CroutonLayoutResponsiveRenderer']) {
      expect(src).not.toContain(banned)
    }
  })
})
