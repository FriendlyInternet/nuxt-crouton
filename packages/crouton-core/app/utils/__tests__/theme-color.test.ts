// covers: T1
import { afterEach, describe, expect, it } from 'vitest'
import { darkFallbackFor, nudgeFixedFrame, pageBackground, schemeFor, syncThemeColor, themeColorFor, toRgb } from '../theme-color'

function reset() {
  document.documentElement.className = ''
  document.documentElement.removeAttribute('style')
  document.body.removeAttribute('style')
  document.head.querySelectorAll('style[data-test]').forEach(s => s.remove())
  document.body.innerHTML = ''
}

function setBodyBg(color: string) {
  document.body.style.backgroundColor = color
}

describe('theme-color (#5199)', () => {
  afterEach(reset)

  it('light page reports white and light, then follows a switch to dark', () => {
    setBodyBg('rgb(255, 255, 255)')
    expect(syncThemeColor(document)).toEqual({ themeColor: 'rgb(255, 255, 255)', colorScheme: 'light' })

    document.documentElement.classList.add('dark')
    setBodyBg('rgb(23, 23, 23)')
    expect(syncThemeColor(document)).toEqual({ themeColor: 'rgb(23, 23, 23)', colorScheme: 'dark' })
  })

  it('reads a stylesheet rule keyed on the mode class and updates on change', () => {
    const style = document.createElement('style')
    style.setAttribute('data-test', '')
    style.textContent = 'body{background-color:rgb(255,255,255)} .dark body{background-color:rgb(23,23,23)}'
    document.head.appendChild(style)
    expect(syncThemeColor(document)).toEqual({ themeColor: 'rgb(255, 255, 255)', colorScheme: 'light' })
    document.documentElement.classList.add('dark')
    expect(syncThemeColor(document)).toEqual({ themeColor: 'rgb(23, 23, 23)', colorScheme: 'dark' })
  })

  it('editorial: dark mode with a white body still reports light', () => {
    document.documentElement.classList.add('dark')
    setBodyBg('rgb(255, 255, 255)')
    expect(syncThemeColor(document)?.colorScheme).toBe('light')
  })

  it('transparent body falls back to html; both transparent → null', () => {
    setBodyBg('rgba(0, 0, 0, 0)')
    document.documentElement.style.backgroundColor = 'rgb(15, 23, 42)'
    expect(pageBackground(document)).toBe('rgb(15, 23, 42)')
    expect(syncThemeColor(document)?.colorScheme).toBe('dark')

    document.documentElement.style.backgroundColor = 'transparent'
    expect(pageBackground(document)).toBeNull()
    expect(syncThemeColor(document)).toBeNull()
  })

  it('schemeFor parses rgb/rgba, hex, oklch and oklab; rejects the rest', () => {
    expect(schemeFor('rgb(0, 0, 0)')).toBe('dark')
    expect(schemeFor('rgba(250, 250, 250, 1)')).toBe('light')
    expect(schemeFor('#fff')).toBe('light')
    expect(schemeFor('oklch(0.2 0 0)')).toBe('dark')
    expect(schemeFor('oklab(0.985 0 0)')).toBe('light')
    expect(schemeFor('lab(20 0 0)')).toBeNull()
    expect(schemeFor(null)).toBeNull()
  })

  it('real Nuxt UI colours: slate-900 (velo dark --ui-bg) in both serialisations is dark', () => {
    // Tailwind 4 slate-900, as in velo's deployed CSS; Chrome/Safari report the computed value as decimals.
    expect(toRgb('oklch(20.8% 0.042 265.755)')).toEqual([15, 23, 43])
    expect(toRgb('oklch(0.208 0.042 265.755)')).toEqual([15, 23, 43])
    expect(schemeFor('oklch(0.208 0.042 265.755)')).toBe('dark')
    // neutral-50 / white
    expect(schemeFor('oklch(0.985 0 0)')).toBe('light')
  })

  it('oklch page colour is written as hex', () => {
    setBodyBg('rgb(1, 2, 3)')
    const view = document.defaultView!
    const real = view.getComputedStyle.bind(view)
    view.getComputedStyle = ((el: Element) => el === document.body
      ? { backgroundColor: 'oklch(0.208 0.042 265.755)' }
      : real(el)) as typeof view.getComputedStyle
    try {
      expect(syncThemeColor(document)).toEqual({ themeColor: '#0f172b', colorScheme: 'dark' })
    } finally {
      view.getComputedStyle = real
    }
  })

  it('themeColorFor falls back to the mode when the colour is unreadable', () => {
    expect(themeColorFor(document, 'dark', '#0f172a')).toEqual({ themeColor: '#0f172a', colorScheme: 'dark' })
    expect(themeColorFor(document, 'light', '#0f172a')).toEqual({ themeColor: '#ffffff', colorScheme: 'light' })
  })

  it('nudgeFixedFrame sets then clears the frame colour across two frames', () => {
    setBodyBg('rgb(23, 23, 23)')
    const frame = document.createElement('div')
    frame.className = 'crouton-doc-scroll'
    document.body.appendChild(frame)
    const queue: FrameRequestCallback[] = []
    const raf = (cb: FrameRequestCallback) => {
      queue.push(cb)
      return queue.length
    }

    nudgeFixedFrame(document, raf)
    expect(frame.style.backgroundColor).toBe('')
    queue.shift()!(0)
    expect(frame.style.backgroundColor).toBe('rgb(23, 23, 23)')
    queue.shift()!(0)
    expect(frame.style.backgroundColor).toBe('')
    expect(queue).toHaveLength(0)
  })

  it('nudgeFixedFrame does nothing without the frame', () => {
    setBodyBg('rgb(23, 23, 23)')
    const queue: FrameRequestCallback[] = []
    nudgeFixedFrame(document, (cb) => {
      queue.push(cb)
      return 1
    })
    expect(queue).toHaveLength(0)
  })

  it('darkFallbackFor maps the Nuxt UI neutral, defaulting to slate', () => {
    expect(darkFallbackFor('zinc')).toBe('#18181b')
    expect(darkFallbackFor(undefined)).toBe('#0f172a')
    expect(darkFallbackFor('unknown')).toBe('#0f172a')
  })
})
