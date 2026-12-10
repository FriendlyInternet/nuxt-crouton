import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed } from 'vue'

// C3 (#4988): CroutonPanel owns the record-form look (formerly Form.vue's getSlideoverUi); Form.vue uses it since #5047.
Object.assign(globalThis, {
  computed,
  useT: () => ({ t: (key: string) => key })
})

const recorded: { props: Record<string, any>, attrs: Record<string, any> }[] = []

const stubs = {
  USlideover: {
    inheritAttrs: false,
    props: ['open', 'title', 'description', 'side', 'portal', 'close', 'ui', 'class', 'content'],
    emits: ['update:open', 'after:leave'],
    setup(props: any, { attrs }: any) {
      recorded.push({ props, attrs })
      const cls = computed(() => [props.class].flat(Infinity).filter(Boolean).join(' '))
      return { cls }
    },
    template: '<section :data-class="cls"><h2>{{ title }}</h2><header><slot name="actions" /></header><slot name="body" /></section>'
  },
  UButton: {
    props: ['icon', 'title'],
    emits: ['click'],
    template: '<button :data-icon="icon" :title="title" @click="$emit(\'click\', $event)" />'
  }
}

async function mountPanel(props: Record<string, any> = {}, extraSlots: Record<string, string> = {}) {
  recorded.length = 0
  const Panel = (await import('../../app/components/Panel.vue')).default
  const w = mount(Panel, {
    props: { title: 'Map', open: true, ...props },
    slots: { body: '<p data-body>body</p>', actions: '<i data-extra />', ...extraSlots },
    global: { stubs }
  })
  return { w, slideover: () => recorded[recorded.length - 1]! }
}

// The record-form look (formerly Form.vue's getSlideoverUi), character for character
const baseTransition = 'transition-[width,max-width,left,right] duration-[400ms] ease-in-out'
const formRightUi = {
  content: `fixed right-0 inset-y-0 w-full max-w-2xl ${baseTransition}`,
  body: `flex-1 overflow-y-auto p-3 sm:p-4 [--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem] ${baseTransition}`,
  header: 'flex items-center gap-1.5 px-4 py-2 sm:p-4 sm:px-6 sm:min-h-16 border-b border-gray-200 dark:border-gray-700',
  description: 'sr-only sm:not-sr-only'
}
const formExpandedUi = {
  content: `fixed inset-0 w-screen max-w-none ${baseTransition}`,
  overlay: 'fixed inset-0 bg-gray-900/80 backdrop-blur-sm transition-opacity duration-300',
  body: `flex-1 overflow-y-auto p-4 sm:p-4 [--crouton-panel-pad:1rem] sm:[--crouton-panel-pad:1rem] ${baseTransition}`,
  header: 'flex items-center gap-1.5 px-4 py-2 sm:p-4 sm:px-6 sm:min-h-16 border-b border-gray-200 dark:border-gray-700',
  description: 'sr-only sm:not-sr-only'
}

describe('CroutonPanel', () => {
  it('renders the title, the actions slot, expand and close, and the body', async () => {
    const { w } = await mountPanel()
    expect(w.find('h2').text()).toBe('Map')
    expect(w.find('[data-extra]').exists()).toBe(true)
    expect(w.find('button[title="form.expand"]').exists()).toBe(true)
    expect(w.find('button[title="form.close"]').exists()).toBe(true)
    expect(w.find('[data-body]').exists()).toBe(true)
  })

  it('T4: header order is actions · Expand · primary · ✕', async () => {
    const { w } = await mountPanel({}, { primary: '<b data-primary />' })
    const order = w.find('header').element.querySelectorAll('[data-extra], button, [data-primary]')
    const names = Array.from(order).map(el =>
      el.hasAttribute('data-extra') ? 'actions' : el.hasAttribute('data-primary') ? 'primary' : el.getAttribute('title'))
    expect(names).toEqual(['actions', 'form.expand', 'primary', 'form.close'])
  })

  it('T4: body is p-3 sm:p-4 (expanded p-4 sm:p-4) and sets --crouton-panel-pad', async () => {
    let { slideover } = await mountPanel()
    expect(slideover().props.ui.body).toContain('p-3 sm:p-4')
    expect(slideover().props.ui.body).toContain('[--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem]')
    ;({ slideover } = await mountPanel({ expanded: true }))
    expect(slideover().props.ui.body).toContain('p-4 sm:p-4')
    expect(slideover().props.ui.body).toContain('[--crouton-panel-pad:1rem] sm:[--crouton-panel-pad:1rem]')
  })

  it('✕ emits update:open false', async () => {
    const { w } = await mountPanel()
    await w.find('button[title="form.close"]').trigger('click')
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('expand emits update:expanded true', async () => {
    const { w } = await mountPanel()
    await w.find('button[title="form.expand"]').trigger('click')
    expect(w.emitted('update:expanded')?.at(-1)).toEqual([true])
  })

  it('passes the level class, plus the expanded class when expanded', async () => {
    let { w } = await mountPanel({ level: 2 })
    expect(w.find('section').attributes('data-class')).toBe('crouton-slideover-level-2')
    ;({ w } = await mountPanel({ level: 2, expanded: true }))
    expect(w.find('section').attributes('data-class')).toBe('crouton-slideover-level-2 crouton-slideover-expanded')
    expect(w.find('button[title="form.collapse"]').exists()).toBe(true)
  })

  it('ui equals the record-form look (formerly Form.vue\'s getSlideoverUi) for right/collapsed and expanded', async () => {
    let { slideover } = await mountPanel()
    expect(slideover().props.ui).toEqual(formRightUi)
    expect(slideover().props.side).toBe('right')
    expect(slideover().props.close).toBe(false)
    ;({ slideover } = await mountPanel({ expanded: true }))
    expect(slideover().props.ui).toEqual(formExpandedUi)
  })

  it('passes no style and no content (no z-index, no top/height)', async () => {
    const { slideover } = await mountPanel({ level: 3 })
    expect(slideover().props.content).toBeUndefined()
    expect(slideover().attrs.style).toBeUndefined()
  })

  it('a left panel does not get the right-side classes', async () => {
    const { slideover } = await mountPanel({ side: 'left' })
    expect(slideover().props.side).toBe('left')
    expect(slideover().props.ui.content ?? '').not.toContain('right-0')
    expect(slideover().props.ui.body).toBe(formRightUi.body)
  })

  it('passes portal through (default true)', async () => {
    let { slideover } = await mountPanel()
    expect(slideover().props.portal).toBe(true)
    ;({ slideover } = await mountPanel({ portal: '#panels' }))
    expect(slideover().props.portal).toBe('#panels')
  })
})
