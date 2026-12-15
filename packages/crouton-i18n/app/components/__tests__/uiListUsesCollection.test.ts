import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// covers: T3 — Rule: an admin list of rows renders through CroutonCollection,
// not a hand-built table with its own pager.
describe('TranslationsUiList uses the standard list', () => {
  const source = readFileSync(
    resolve(import.meta.dirname, '../../collection-components/UiList.vue'),
    'utf8'
  )

  it('renders through <CroutonCollection>', () => {
    expect(source).toContain('<CroutonCollection')
  })

  it('has no hand-built <UTable> or <UPagination>', () => {
    expect(source).not.toContain('<UTable')
    expect(source).not.toContain('<UPagination')
  })
})
