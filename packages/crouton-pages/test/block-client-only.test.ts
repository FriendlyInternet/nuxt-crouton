/**
 * #5517 — which blocks render in the browser only. The collection block is drawn on the
 * server on public pages and stays client-only in admin views; embeds always client-only;
 * addon blocks follow their `clientOnly` flag. A source check pins that BlockContent.vue
 * uses the shared helper rather than its own collection-block test.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { isAdminView, isClientOnlyBlock } from '../app/utils/block-display'

const blockContentSource = readFileSync(resolve(__dirname, '../app/components/BlockContent.vue'), 'utf8')

describe('isClientOnlyBlock (#5517)', () => {
  it('collectionBlock: server-drawn on public pages, client-only in admin views', () => {
    expect(isClientOnlyBlock('collectionBlock', { adminView: false })).toBe(false)
    expect(isClientOnlyBlock('collectionBlock', { adminView: true })).toBe(true)
  })

  it('embedBlock is client-only everywhere', () => {
    expect(isClientOnlyBlock('embedBlock', { adminView: false })).toBe(true)
    expect(isClientOnlyBlock('embedBlock', { adminView: true })).toBe(true)
  })

  it('addon blocks follow their clientOnly flag', () => {
    expect(isClientOnlyBlock('chartBlock', { adminView: false, addonClientOnly: true })).toBe(true)
    expect(isClientOnlyBlock('chartBlock', { adminView: false })).toBe(false)
    expect(isClientOnlyBlock('heroBlock', { adminView: true })).toBe(false)
  })

  it('isAdminView: a path with /admin/', () => {
    expect(isAdminView('/admin/test1/pages-preview')).toBe(true)
    expect(isAdminView('/test1/fr/library')).toBe(false)
  })

  it('BlockContent.vue uses the shared helper, with no local collectionBlock client-only test', () => {
    expect(blockContentSource).toMatch(/from '\.\.\/utils\/block-display'/)
    expect(blockContentSource).toMatch(/blockIsClientOnly\(type, \{ adminView: adminView\.value, addonClientOnly: getAddonBlock\(type\)\?\.clientOnly \}\)/)
    expect(blockContentSource).not.toMatch(/type === 'collectionBlock'/)
  })
})
