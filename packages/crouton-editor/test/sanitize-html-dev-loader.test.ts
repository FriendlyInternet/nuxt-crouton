// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'

// Vite's dev SSR loader (vite-node) inlines CommonJS `xss` in Nuxt 5 mode and
// only `default` survives — the named FilterXSS reads as undefined (#5612).
vi.mock('xss', async (importOriginal) => {
  const real: any = await importOriginal()
  return { default: real.default, FilterXSS: undefined, filterXSS: undefined }
})

describe('sanitizeHtml when xss is loaded the way the dev server loads it', () => {
  // covers: T1
  it('still loads and cleans exactly as before', async () => {
    const { sanitizeHtml } = await import('../app/utils/sanitize-html')
    expect(sanitizeHtml('<p>a</p><script>x</script><a href="javascript:1">b</a>')).toBe('<p>a</p><a>b</a>')
    expect(sanitizeHtml('<a href="https://x.y" target="_blank">d</a>'))
      .toBe('<a href="https://x.y" target="_blank" rel="noopener noreferrer">d</a>')
  })
})
