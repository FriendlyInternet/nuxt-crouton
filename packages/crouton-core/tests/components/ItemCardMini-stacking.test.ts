import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// #4451 — the edit pencil on a reference chip sits BEHIND the chip at rest (a
// small tab peeking out at the top) and slides up above it on hover. 757a2a6ce
// dropped the badge's stacking, so the pencil painted over the end of the
// label. Source-level guard (no mount: the SFC uses top-level await).

const source = readFileSync(
  join(import.meta.dirname, '../../app/components/ItemCardMini.vue'),
  'utf8'
)
const template = source.slice(source.indexOf('<template>'))

function classStrings(text: string): string[][] {
  return [...text.matchAll(/\sclass="([^"]*)"/g)].map(m => m[1]!.split(/\s+/).filter(Boolean))
}

describe('ItemCardMini pencil stacking', () => {
  // covers: T1
  it('keeps the pencil behind the badge inside an isolated wrapper that hugs the chip', () => {
    const classes = classStrings(template)

    const wrapper = classes.find(tokens => tokens.includes('group'))
    expect(wrapper, 'wrapper with class "group"').toBeDefined()
    expect(wrapper).toEqual(expect.arrayContaining(['relative', 'isolate', 'w-fit']))

    const pencil = classes.find(tokens => tokens.includes('group-hover:-top-6'))
    expect(pencil, 'pencil wrapper with group-hover:-top-6').toBeDefined()
    expect(pencil).toEqual(expect.arrayContaining(['-z-10', 'absolute', 'group-hover:scale-110']))

    const badge = template.match(/<UBadge[^>]*>/)?.[0]
    expect(badge, 'UBadge tag').toBeDefined()
    expect(badge).not.toMatch(/(^|[\s"'])z-\d+/)
  })
})
