/**
 * #5377 — wiring a unit test can't reach: the public page component redirects a
 * binder item to its own address (302, through the custom-domain `forward`) and
 * builds canonical/hreflang from `meta.itemPaths`; only the public routes render
 * it, so the admin preview never redirects (case 12). The helpers themselves are
 * covered in test/page-path.test.ts; the real SSR 302 is checked on the preview (T5).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8')

describe('PublicPage item address wiring (#5377)', () => {
  const source = read('app/components/PublicPage.vue')

  // covers: T4
  it('redirects through binderItemRedirectPath with a 302 via forward', () => {
    expect(source).toContain('binderItemRedirectPath(')
    expect(source).toMatch(/navigateTo\(forward\(/)
    expect(source).toContain('redirectCode: 302')
    expect(source).not.toContain('redirectCode: 301')
    // awaited during setup (SSR 302) and re-run on in-app navigation
    expect(source).toContain('await redirectToItemAddress()')
    expect(source).toMatch(/watch\(pageResponse, \(\) => redirectToItemAddress\(\)\)/)
  })

  // covers: T4
  it('canonical, og:url and hreflang use withItemSegment (case 9)', () => {
    expect(source.match(/withItemSegment\(canonicalPath\.value, pageMeta\.value\?\.itemPaths, urlLocale\.value, urlLocale\.value\)/g)).toHaveLength(2)
    expect(source).toContain('withItemSegment(localePath, pageMeta.value?.itemPaths, loc.code, urlLocale.value)')
  })

  // covers: T4
  it('only the public routes render CroutonPagesPublicPage; the admin preview does not (case 12)', () => {
    expect(read('app/pages/[team]/[locale]/[...slug].vue')).toContain('<CroutonPagesPublicPage')
    expect(read('app/pages/[team]/[...slug].vue')).toContain('<CroutonPagesPublicPage')
    const preview = read('app/pages/admin/[team]/pages-preview.vue')
    expect(preview).not.toContain('<CroutonPagesPublicPage')
    expect(preview).toContain('<CroutonPagesRenderer')
  })
})
