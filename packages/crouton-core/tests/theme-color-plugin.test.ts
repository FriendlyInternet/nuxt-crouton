// covers: T1
/**
 * Runs the real `app/plugins/crouton-theme-color.ts` (#5199): its watch on the
 * colour mode and the head writes, light → dark → light.
 *
 * Nuxt's auto-imports (defineNuxtPlugin, useHead, useColorMode, useAppConfig)
 * are stubbed as globals; `watch`/`nextTick`/`ref` are Vue's real ones.
 * `getComputedStyle` is stubbed for <body> because happy-dom resolves neither
 * `var()` nor `oklch()` (it returns the raw light value for every mode), so it
 * returns what Chrome/Safari report on velo: white in light, Tailwind 4
 * slate-900 as `oklch(0.208 0.042 265.755)` in dark.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, watch } from 'vue'

type Meta = Record<string, string>

const LIGHT = 'rgb(255, 255, 255)'
const SLATE_900 = 'oklch(0.208 0.042 265.755)'

async function setup(pageColor: (mode: string) => string | null) {
  vi.resetModules()
  const mode = ref('light')
  const heads: Meta[][] = []
  const patches: Meta[][] = []
  const frames: FrameRequestCallback[] = []

  vi.stubGlobal('defineNuxtPlugin', (fn: () => void) => fn)
  vi.stubGlobal('useAppConfig', () => ({ ui: { colors: { neutral: 'slate' } } }))
  vi.stubGlobal('useColorMode', () => mode)
  vi.stubGlobal('useHead', (input: { meta: Meta[] }) => {
    heads.push(input.meta)
    return { patch: (p: { meta: Meta[] }) => patches.push(p.meta) }
  })
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })

  const view = document.defaultView!
  const real = view.getComputedStyle.bind(view)
  vi.spyOn(view, 'getComputedStyle').mockImplementation(((el: Element) => el === document.body
    ? { backgroundColor: pageColor(mode.value) ?? 'rgba(0, 0, 0, 0)' }
    : el === document.documentElement ? { backgroundColor: 'rgba(0, 0, 0, 0)' } : real(el)) as typeof view.getComputedStyle)

  const plugin = (await import('../app/plugins/crouton-theme-color')).default as unknown as () => void
  plugin()

  // The watcher runs on Vue's pre-flush queue, then the plugin waits one nextTick.
  async function ticks() {
    await nextTick()
    await nextTick()
  }

  async function flush() {
    await ticks()
    while (frames.length) frames.shift()!(0)
  }

  async function switchTo(next: 'light' | 'dark', drain = true) {
    mode.value = next
    document.documentElement.classList.toggle('dark', next === 'dark')
    if (drain) await flush()
    else await ticks()
  }

  return { heads, patches, flush, switchTo, frames }
}

describe('crouton-theme-color plugin (#5199)', () => {
  beforeEach(() => {
    document.documentElement.className = ''
    document.body.innerHTML = ''
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('first paint: emits light and dark media-keyed theme-color metas', async () => {
    const { heads } = await setup(() => LIGHT)
    expect(heads[0]).toEqual([
      { key: 'theme-color-light', name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' },
      { key: 'theme-color-dark', name: 'theme-color', content: '#0f172a', media: '(prefers-color-scheme: dark)' }
    ])
  })

  it('follows the real page colour light → dark (oklch) → light', async () => {
    const { patches, flush, switchTo } = await setup(m => (m === 'dark' ? SLATE_900 : LIGHT))
    await flush()
    expect(patches.at(-1)).toEqual([
      { key: 'theme-color-light', name: 'theme-color', content: LIGHT },
      { key: 'color-scheme', name: 'color-scheme', content: 'light' }
    ])

    await switchTo('dark')
    expect(patches.at(-1)).toEqual([
      { key: 'theme-color-light', name: 'theme-color', content: '#0f172b' },
      { key: 'color-scheme', name: 'color-scheme', content: 'dark' }
    ])

    await switchTo('light')
    expect(patches.at(-1)).toEqual([
      { key: 'theme-color-light', name: 'theme-color', content: LIGHT },
      { key: 'color-scheme', name: 'color-scheme', content: 'light' }
    ])
    expect(patches).toHaveLength(3)
  })

  it('unreadable page colour still follows the mode instead of keeping the old one', async () => {
    const { patches, flush, switchTo } = await setup(() => null)
    await flush()
    await switchTo('dark')
    expect(patches.at(-1)).toEqual([
      { key: 'theme-color-light', name: 'theme-color', content: '#0f172a' },
      { key: 'color-scheme', name: 'color-scheme', content: 'dark' }
    ])
  })

  it('nudges the fixed admin frame on a switch, not on load', async () => {
    const { flush, switchTo, frames } = await setup(m => (m === 'dark' ? SLATE_900 : LIGHT))
    const frame = document.createElement('div')
    frame.className = 'crouton-doc-scroll'
    document.body.appendChild(frame)
    await flush()
    expect(frame.style.backgroundColor).toBe('')

    await switchTo('dark', false)
    frames.shift()!(0) // plugin frame: head patch, then the nudge queues its first frame
    expect(frame.style.backgroundColor).toBe('')
    frames.shift()!(0) // nudge frame 1: paint the page colour inline (the hex, valid everywhere)
    expect(frame.style.backgroundColor).not.toBe('')
    expect(frame.style.backgroundColor).not.toBe(LIGHT)
    frames.shift()!(0) // nudge frame 2: clear it again
    expect(frame.style.backgroundColor).toBe('')
    expect(frames).toHaveLength(0)
  })
})
