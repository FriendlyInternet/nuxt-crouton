import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MORE_LINES } from '../app/utils/more-lines'
import { APPS_TABS, tabFromQuery } from '../app/utils/apps-tabs'

// More's rule (#6040): every screen not in the bar has its own line on More, and a line opens exactly the
// screen it names.

const pagesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../app/pages')

describe('MORE_LINES', () => {
  it('has seven lines, label and address as pairs, in order', () => {
    expect(MORE_LINES).toHaveLength(7)
    expect(MORE_LINES.map(l => l.to)).toEqual(['/inbox', '/apps', '/apps?tab=decisions', '/apps?tab=changelog', '/apps?tab=clock', '/apps?tab=pipeline', '/connections'])
    expect(MORE_LINES.map(l => [l.label, l.to])).toEqual([
      ['Inbox', '/inbox'],
      ['Apps', '/apps'],
      ['Decisions', '/apps?tab=decisions'],
      ['Changelog', '/apps?tab=changelog'],
      ['Clock', '/apps?tab=clock'],
      ['Pipeline', '/apps?tab=pipeline'],
      ['Claude connections', '/connections']
    ])
  })

  it('every line has a label, a description and an icon', () => {
    for (const l of MORE_LINES) {
      expect(l.label, l.to).not.toBe('')
      expect(l.description, l.to).not.toBe('')
      expect(l.icon, l.to).not.toBe('')
    }
  })

  it('a line can only name a tab that exists', () => {
    for (const l of MORE_LINES) {
      const tab = new URLSearchParams(l.to.split('?')[1] ?? '').get('tab')
      if (tab !== null) expect(tabFromQuery(tab)).toBe(tab)
    }
  })

  it('every top-level page except index, more and signin has a line', () => {
    const pages = readdirSync(pagesDir, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.vue'))
      .map(e => e.name.replace(/\.vue$/, ''))
      .filter(n => !['index', 'more', 'signin'].includes(n))
    expect(pages.length).toBeGreaterThan(0)
    const paths = MORE_LINES.map(l => l.to.split('?')[0])
    for (const p of pages) expect(paths, p).toContain(`/${p}`)
  })

  it('every Apps tab has a line', () => {
    for (const t of APPS_TABS) {
      const to = t.slot === 'apps' ? '/apps' : `/apps?tab=${t.slot}`
      expect(MORE_LINES.map(l => l.to), t.slot).toContain(to)
    }
  })
})
