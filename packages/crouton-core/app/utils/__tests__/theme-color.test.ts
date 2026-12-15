import { afterEach, describe, expect, it } from 'vitest'
import { darkFallbackFor, nudgeFixedFrame, pageBackground, schemeFor, syncThemeColor } from '../theme-color'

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

  it('schemeFor parses rgb/rgba and rejects the rest', () => {
    expect(schemeFor('rgb(0, 0, 0)')).toBe('dark')
    expect(schemeFor('rgba(250, 250, 250, 1)')).toBe('light')
    expect(schemeFor('oklch(0.2 0 0)')).toBeNull()
    expect(schemeFor(null)).toBeNull()
  })

  it('nudgeFixedFrame sets then clears the frame colour across two frames', () => {
    setBodyBg('rgb(23, 23, 23)')
    const frame = document.createElement('div')
    frame.className = 'crouton-doc-scroll'
    document.body.appendChild(frame)
    const queue: FrameRequestCallback[] = []
    const raf = (cb: FrameRequestCallback) => { queue.push(cb); return queue.length }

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
    nudgeFixedFrame(document, (cb) => { queue.push(cb); return 1 })
    expect(queue).toHaveLength(0)
  })

  it('darkFallbackFor maps the Nuxt UI neutral, defaulting to slate', () => {
    expect(darkFallbackFor('zinc')).toBe('#18181b')
    expect(darkFallbackFor(undefined)).toBe('#0f172a')
    expect(darkFallbackFor('unknown')).toBe('#0f172a')
  })
})
