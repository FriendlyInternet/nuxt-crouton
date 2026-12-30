import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import { computed, createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { appDir, cleanupPageSsr, compile } from './helpers/page-ssr'
import { barEntryFor } from '../app/utils/app-bar'

// Server-renders the REAL components/AppBar.vue (#5961) with useRoute stubbed per path. The UButton stub
// prints the label, `to` and `aria-current`, so the test sees which entry the bar marks.

afterEach(cleanupPageSsr)

const buttonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h('a', { 'data-to': attrs.to, 'aria-current': attrs['aria-current'] }, attrs.label as string)
})

async function renderBar(path: string) {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useRoute', () => ({ path }))
  const Bar = await compile(resolve(appDir, 'components/AppBar.vue'))
  const app = createSSRApp(defineComponent({ setup: () => () => h(Bar) }))
  app.component('UButton', buttonStub)
  return renderToString(app)
}

describe('barEntryFor', () => {
  it.each([
    ['/', 'map'],
    ['/map', 'map'],
    ['/inbox', 'more'],
    ['/more', 'more'],
    ['/apps', 'more'],
    ['/connections', 'more'],
    ['/signin', null]
  ])('%s → %s', (path, entry) => {
    expect(barEntryFor(path)).toBe(entry)
  })
})

describe('the bottom bar server render', () => {
  it.each([
    ['/', 'Map'],
    ['/map', 'Map'],
    ['/inbox', 'More'],
    ['/more', 'More'],
    ['/apps', 'More'],
    ['/connections', 'More']
  ])('on %s exactly one entry is marked: %s', async (path, label) => {
    const html = await renderBar(path)
    const marked = [...html.matchAll(/aria-current="page"[^>]*>([^<]*)</g)].map(m => m[1])
    expect(marked).toEqual([label])
    // Exactly two entries (#6028): Map at `/` and More.
    expect([...html.matchAll(/data-to="([^"]*)"/g)].map(m => m[1])).toEqual(['/', '/more'])
    expect([...html.matchAll(/data-to="[^"]*"[^>]*>([^<]*)</g)].map(m => m[1])).toEqual(['Map', 'More'])
  })
})
