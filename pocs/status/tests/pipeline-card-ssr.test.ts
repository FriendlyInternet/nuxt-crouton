import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { appDir, cleanupPageSsr, compile, visible } from './helpers/page-ssr'

// #6097 — the REAL components/dashboard/PipelineCard.vue: with `fill` (the map) the card is a top-aligned flex
// column, so a short title starts at the top instead of the middle (a <button> centres its content by itself);
// without it (the Pipeline tab) the card is the plain block it always was. ULink is the raw stub: a <button>
// without `to`, an <a> with it.

afterEach(cleanupPageSsr)

const linkStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => attrs.to
    ? h('a', { href: attrs.to, class: attrs.class }, slots.default?.())
    : h('button', { type: 'button', class: attrs.class }, slots.default?.())
})

async function render(props: Record<string, unknown>) {
  const Card = await compile(resolve(appDir, 'components/dashboard/PipelineCard.vue'))
  const item = { number: 42, title: 'Short', url: 'https://gh/42', checksRed: false }
  const app = createSSRApp(defineComponent({ setup: () => () => h(Card, { item, ...props }) }))
  app.component('ULink', linkStub)
  app.component('UBadge', defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }))
  const html = visible(await renderToString(app))
  const root = (html.match(/^<(?:a|button)[^>]*class="([^"]*)"/)?.[1] ?? '').split(/\s+/)
  const title = (html.match(/<span class="([^"]*)">Short<\/span>/)?.[1] ?? '').split(/\s+/)
  return { root, title }
}

describe('PipelineCard layout (#6097)', () => {
  // covers: T3
  it('with fill: a top-aligned flex column, not block; the title does not shrink', async () => {
    const { root, title } = await render({ fill: true, link: false })
    expect(root).toEqual(expect.arrayContaining(['flex', 'flex-col', 'justify-start', 'h-full', 'overflow-hidden']))
    expect(root).not.toContain('block')
    expect(title).toEqual(expect.arrayContaining(['line-clamp-2', 'shrink-0']))
  })

  // covers: T3
  it('without fill (the Pipeline tab): the plain block card', async () => {
    const { root, title } = await render({})
    expect(root).toContain('block')
    expect(root).not.toContain('flex-col')
    expect(title).toContain('block')
  })
})
