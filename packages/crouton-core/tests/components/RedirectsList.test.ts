import { describe, it, expect } from 'vitest'
import { computed, defineComponent, h, ref, Suspense } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

// The SFC relies on Nuxt auto-imports (and has a top-level await)
Object.assign(globalThis, {
  computed,
  useT: () => ({ t: (k: string) => k }),
  useCollectionQuery: async () => ({ items: ref([]), pending: ref(false) })
})

const row = { original: { fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true } }
let seenLayout: unknown

const stubs = {
  CroutonCollection: defineComponent({
    props: ['layout'],
    setup(props, { slots }) {
      seenLayout = props.layout
      return () => h('div', [
        h('div', { class: 'from' }, slots['fromPath-cell']?.({ row })),
        h('div', { class: 'to' }, slots['toPath-cell']?.({ row }))
      ])
    }
  }),
  CroutonTableHeader: true,
  UBadge: true,
  CroutonBoolean: true
}

describe('RedirectsList', () => {
  // covers: T5
  it('uses the mobile-friendly layout and shows the target only in its own column', async () => {
    const RedirectsList = (await import('../../app/components/RedirectsList.vue')).default
    const w = mount(defineComponent({ render: () => h(Suspense, null, { default: () => h(RedirectsList) }) }), {
      global: { stubs, mocks: { $t: (k: string) => k } }
    })
    await flushPromises()
    expect(seenLayout).toBe('mobile-friendly')
    const from = w.find('.from').text()
    expect(from).toContain('/old')
    expect(from).not.toContain('→')
    expect(from).not.toContain('/new')
    expect(w.find('.to').text()).toBe('/new')
  })
})
