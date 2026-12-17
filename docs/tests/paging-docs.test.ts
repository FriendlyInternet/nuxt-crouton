import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #5404: the docs must not tell a reader to write server code for paging (the generated list
// route already handles page/pageSize), must name the real migration command for rate limiting,
// and must say `--force` when regenerating an existing collection for i18n.

const contentDir = fileURLToPath(new URL('../content', import.meta.url))
const read = (rel: string) => readFileSync(join(contentDir, rel), 'utf8')

function markdownFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...markdownFiles(full))
    else if (name.endsWith('.md')) out.push(full)
  }
  return out
}

// covers: T1
describe('Paging and regenerate docs (#5404)', () => {
  it('no page under docs/content says "add the parameter"', () => {
    const files = markdownFiles(contentDir)
    expect(files.length).toBeGreaterThan(0)
    const hits = files.filter(f => readFileSync(f, 'utf8').includes('add the parameter'))
    expect(hits).toEqual([])
  })

  it('data-operations and faq both link to the Pages section', () => {
    expect(read('2.fundamentals/4.data-operations.md')).toContain('](#pages)')
    expect(read('9.reference/2.faq.md')).toContain('](/fundamentals/data-operations#pages)')
  })

  it('rate-limiting names pnpm db:generate, not nuxt db generate', () => {
    const md = read('7.advanced/6.rate-limiting.md')
    expect(md).not.toContain('nuxt db generate')
    expect(md).toContain('pnpm db:generate')
  })

  it('internationalization says --force for an existing collection', () => {
    expect(read('6.features/1.internationalization.md')).toContain('--force')
  })
})
