/**
 * #4613 T1 — `markdownToBlocks`: markdown → the page editor's TipTap nodes, so
 * Claude can give create_page / edit_page a markdown text instead of block JSON.
 * The node and mark names are the ones the editor and the public renderer use
 * (crouton-pages block-html.ts, crouton-collab tiptap-yjs.ts).
 */
import { describe, it, expect } from 'vitest'
import { markdownToBlocks } from '../server/mcp-pages/lib/markdown'

const t = (text: string, ...marks: Array<string | { type: string, attrs: Record<string, unknown> }>) =>
  marks.length ? { type: 'text', text, marks: marks.map(m => typeof m === 'string' ? { type: m } : m) } : { type: 'text', text }
const p = (...content: any[]) => ({ type: 'paragraph', content })
const li = (...content: any[]) => ({ type: 'listItem', content })
const link = (href: string) => ({ type: 'link', attrs: { href } })

describe('markdownToBlocks (#4613)', () => {
  // covers: T1
  it('headings (ATX and setext) and paragraphs', () => {
    expect(markdownToBlocks('# One\n\n### Three ###\n\nTwo\n---\n\nPlain text\nsame paragraph')).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [t('One')] },
      { type: 'heading', attrs: { level: 3 }, content: [t('Three')] },
      { type: 'heading', attrs: { level: 2 }, content: [t('Two')] },
      p(t('Plain text same paragraph'))
    ])
  })

  // covers: T1
  it('bold, italic, code, strike, links incl. mailto: and autolinks', () => {
    expect(markdownToBlocks('A **b** _i_ `c` ~~s~~ [site](https://x.io) [mail](mailto:a@b.c) <https://y.io>')).toEqual([
      p(t('A '), t('b', 'bold'), t(' '), t('i', 'italic'), t(' '), t('c', 'code'), t(' '), t('s', 'strike'), t(' '),
        t('site', link('https://x.io')), t(' '), t('mail', link('mailto:a@b.c')), t(' '), t('https://y.io', link('https://y.io')))
    ])
    expect(markdownToBlocks('**[bold link](https://x.io)**')).toEqual([p(t('bold link', 'bold', link('https://x.io')))])
  })

  // covers: T1
  it('a line ending in two spaces or a backslash → hardBreak', () => {
    expect(markdownToBlocks('one  \ntwo\\\nthree')).toEqual([
      p(t('one'), { type: 'hardBreak' }, t('two'), { type: 'hardBreak' }, t('three'))
    ])
  })

  // covers: T1
  it('bullet and ordered lists, nested two deep', () => {
    expect(markdownToBlocks('- a\n- b\n  - c\n    1. d\n- e\n\n3. x\n4. y')).toEqual([
      { type: 'bulletList', content: [
        li(p(t('a'))),
        li(p(t('b')), { type: 'bulletList', content: [
          li(p(t('c')), { type: 'orderedList', attrs: { start: 1 }, content: [li(p(t('d')))] })
        ] }),
        li(p(t('e')))
      ] },
      { type: 'orderedList', attrs: { start: 3 }, content: [li(p(t('x'))), li(p(t('y')))] }
    ])
  })

  // covers: T1
  it('blockquote, fenced code and a divider', () => {
    expect(markdownToBlocks('> quoted **q**\n\n```js\nconst a = 1\n```\n\n***')).toEqual([
      { type: 'blockquote', content: [p(t('quoted '), t('q', 'bold'))] },
      { type: 'codeBlock', attrs: { language: 'js' }, content: [t('const a = 1')] },
      { type: 'horizontalRule' }
    ])
  })

  // covers: T1
  it('an image paragraph → imageBlock with an external src, caption from the title', () => {
    expect(markdownToBlocks('![The team](https://cdn.example.com/team.jpg "Us in 2026")')).toEqual([
      { type: 'imageBlock', attrs: { src: 'https://cdn.example.com/team.jpg', alt: 'The team', caption: 'Us in 2026', width: 'full' } }
    ])
  })

  // covers: T1
  it('text + image + text splits into three blocks; empty paragraphs are dropped', () => {
    expect(markdownToBlocks('Before ![a](https://x.io/a.png) after')).toEqual([
      p(t('Before')),
      { type: 'imageBlock', attrs: { src: 'https://x.io/a.png', alt: 'a', caption: '', width: 'full' } },
      p(t('after'))
    ])
  })

  // covers: T1
  it('an image where a block cannot go (a list item) becomes a link to it', () => {
    expect(markdownToBlocks('- see ![map](https://x.io/m.png)')).toEqual([
      { type: 'bulletList', content: [li(p(t('see '), t('map', link('https://x.io/m.png'))))] }
    ])
  })

  // covers: T1
  it('raw HTML and stray markers are kept as text, never thrown away', () => {
    expect(markdownToBlocks('<div>raw</div>\nsnake_case_name and 2 * 3 * 4')).toEqual([
      p(t('<div>raw</div> snake_case_name and 2 * 3 * 4'))
    ])
    expect(markdownToBlocks('')).toEqual([])
  })

  // covers: T1
  it('long unclosed runs of [ and * stay text and convert fast (no rescan per marker)', () => {
    const started = Date.now()
    const out = markdownToBlocks(`${'['.repeat(20000)} ${'*a '.repeat(10000)}`)
    // Generous for slow/instrumented runs; a rescan per marker takes many seconds here
    expect(Date.now() - started).toBeLessThan(5000)
    expect(out).toHaveLength(1)
    expect(out[0]!.content![0]!.text!.startsWith('[[[')).toBe(true)
  })
})
