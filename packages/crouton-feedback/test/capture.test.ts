// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import {
  componentFileFor,
  cssSelectorFor,
  buildAnnotation,
  formatAnnotationMarkdown,
  safeUrl,
  type Annotation
} from '../src/runtime/overlay/capture'

describe('overlay capture helpers', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('walks up to the nearest data-feedback-src stamp', () => {
    document.body.innerHTML
      = `<div data-feedback-src="app/components/Card.vue"><section><span id="t">hi</span></section></div>`
    expect(componentFileFor(document.getElementById('t'))).toBe('app/components/Card.vue')
  })

  it('returns null when no ancestor is stamped', () => {
    document.body.innerHTML = `<div><span id="t">hi</span></div>`
    expect(componentFileFor(document.getElementById('t'))).toBeNull()
  })

  // covers: T1
  it('a tap on empty space (body / html) never gives an empty selector (#5409)', () => {
    document.body.innerHTML = `<div><p>a</p><p>b</p></div><span id="x">y</span>`
    expect(cssSelectorFor(document.body)).toBe('body')
    expect(cssSelectorFor(document.documentElement)).toBe('html')
    const second = document.querySelectorAll('p')[1]!
    const sel = cssSelectorFor(second)
    expect(sel).toContain('nth-of-type(2)')
    expect(document.querySelector(sel)).toBe(second)
    expect(cssSelectorFor(document.getElementById('x')!)).toBe('#x')
  })

  it('prefers an id selector when present', () => {
    document.body.innerHTML = `<div><button id="go">x</button></div>`
    expect(cssSelectorFor(document.getElementById('go')!)).toBe('#go')
  })

  it('builds an nth-of-type selector that re-finds the element', () => {
    document.body.innerHTML = `<ul><li>a</li><li>b</li><li>c</li></ul>`
    const third = document.querySelectorAll('li')[2]!
    const sel = cssSelectorFor(third)
    expect(sel).toContain('nth-of-type(3)')
    expect(document.querySelector(sel)).toBe(third)
  })

  it('assembles a full annotation payload', () => {
    document.body.innerHTML
      = `<div data-feedback-src="app/X.vue"><button id="b">go</button></div>`
    const a = buildAnnotation(document.getElementById('b')!, 'make it bigger', '/teams/acme/products')
    expect(a).toMatchObject({
      route: '/teams/acme/products',
      componentFile: 'app/X.vue',
      commentText: 'make it bigger'
    })
    expect(a.boundingBox).toHaveProperty('width')
    expect(typeof a.createdAt).toBe('string')
  })

  it('renders the agent-readable Markdown contract', () => {
    const a: Annotation = {
      route: '/teams/acme/products',
      cssSelector: '#b',
      componentFile: 'app/X.vue',
      boundingBox: { x: 1, y: 2, width: 3, height: 4 },
      commentText: 'make it\nbigger',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const md = formatAnnotationMarkdown(a)
    expect(md).toContain('🎯 **Preview feedback**')
    expect(md).toContain('**Component:** `app/X.vue`')
    expect(md).toContain('**Page:** `/teams/acme/products`')
    // multi-line comment is quoted on every line
    expect(md).toContain('> make it\n> bigger')
  })

  it('marks the component _unknown_ when unstamped', () => {
    const a: Annotation = {
      route: '/x', cssSelector: 'div', componentFile: null,
      boundingBox: { x: 0, y: 0, width: 0, height: 0 },
      commentText: 'hi', createdAt: 't'
    }
    expect(formatAnnotationMarkdown(a)).toContain('**Component:** _unknown_')
  })
})

describe('safeUrl (#5359)', () => {
  // covers: T1
  it('keeps path and harmless params, drops the hash', () => {
    expect(safeUrl('https://velo.pmcp.dev/admin/test1?author=me&design=2&tab=x#frag'))
      .toBe('https://velo.pmcp.dev/admin/test1?author=me&design=2&tab=x')
    expect(safeUrl('https://velo.pmcp.dev/admin/test1#frag')).toBe('https://velo.pmcp.dev/admin/test1')
  })

  // covers: T1
  it('shows secret-looking params as a literal [removed], case-insensitive', () => {
    for (const name of ['token', 'magicKey', 'code', 'api_key', 'apikey', 'accesstoken', 'APIKEY', 'X-API-KEY', 'Token', 'client_secret']) {
      const out = safeUrl(`https://a.dev/p?${name}=s3cr3t&tab=x`)
      expect(out, name).toBe(`https://a.dev/p?${name}=[removed]&tab=x`)
      expect(out, name).not.toContain('s3cr3t')
      expect(out, name).not.toContain('%5B')
    }
  })

  // covers: T1
  it('returns undefined for garbage and non-http input, never echoing it', () => {
    expect(safeUrl('not a url')).toBeUndefined()
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl(42)).toBeUndefined()
    expect(safeUrl(undefined)).toBeUndefined()
    expect(safeUrl('')).toBeUndefined()
  })
})

describe('formatAnnotationMarkdown URL + Build lines (#5359)', () => {
  const base: Annotation = {
    route: '/admin/test1', cssSelector: '#a', componentFile: null,
    boundingBox: { x: 0, y: 0, width: 1, height: 1 },
    commentText: 'hi', env: null, createdAt: 't'
  }
  const sha = 'abcdef1234567890abcdef1234567890abcdef12'

  // covers: T2
  it('adds URL and a linked Build line right after Page', () => {
    const md = formatAnnotationMarkdown({ ...base, url: 'https://velo.pmcp.dev/admin/test1?tab=x' }, { sha, repo: 'FriendlyInternet/nuxt-crouton' })
    const lines = md.split('\n')
    const page = lines.findIndex(l => l.startsWith('- **Page:**'))
    expect(lines[page + 1]).toBe('- **URL:** https://velo.pmcp.dev/admin/test1?tab=x')
    expect(lines[page + 2]).toBe(`- **Build:** [\`abcdef1\`](https://github.com/FriendlyInternet/nuxt-crouton/commit/${sha})`)
  })

  // covers: T2
  it('shows plain code for Build when the repo is missing or invalid', () => {
    expect(formatAnnotationMarkdown(base, { sha })).toContain('- **Build:** `abcdef1`')
    const md = formatAnnotationMarkdown(base, { sha, repo: 'evil repo/../x' })
    expect(md).toContain('- **Build:** `abcdef1`')
    expect(md).not.toContain('github.com')
  })

  // covers: T2
  it('leaves both lines out when not given, so old bodies render as before', () => {
    const md = formatAnnotationMarkdown(base)
    expect(md).not.toContain('**URL:**')
    expect(md).not.toContain('**Build:**')
    expect(formatAnnotationMarkdown(base, { sha: '', repo: 'a/b' })).not.toContain('**Build:**')
  })
})
