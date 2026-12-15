import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'

// Rule (#5197): a full-screen pop-up has one fixed row on top — ← back, the title, optional buttons.

// The SFC relies on Nuxt auto-imports
Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k })
})

const stubs = {
  UButton: {
    inheritAttrs: false,
    props: ['icon', 'variant', 'color', 'size'],
    template: '<button v-bind="$attrs" :data-icon="icon" :data-variant="variant" :data-color="color" :data-size="size"><slot /></button>'
  }
}

async function mountHeader(slots?: Record<string, string>) {
  const FullscreenHeader = (await import('../../app/components/FullscreenHeader.vue')).default
  return mount(FullscreenHeader, {
    props: { title: 'Réservations' },
    slots,
    global: { stubs }
  })
}

describe('FullscreenHeader', () => {
  // covers: T1
  it('renders the title and one ghost neutral sm ← button labelled common.back', async () => {
    const w = await mountHeader()
    expect(w.text()).toContain('Réservations')
    const buttons = w.findAll('button')
    expect(buttons).toHaveLength(1)
    const back = buttons[0]!
    expect(back.attributes('aria-label')).toBe('common.back')
    expect(back.attributes('data-icon')).toBe('i-lucide-arrow-left')
    expect(back.attributes('data-variant')).toBe('ghost')
    expect(back.attributes('data-color')).toBe('neutral')
    expect(back.attributes('data-size')).toBe('sm')
  })

  // covers: T1
  it('clicking ← emits back once', async () => {
    const w = await mountHeader()
    await w.find('button').trigger('click')
    expect(w.emitted('back')).toHaveLength(1)
  })

  // covers: T1
  it('the #actions slot renders at the end; its wrapper is absent without it', async () => {
    const without = await mountHeader()
    const root = without.element as HTMLElement
    expect(root.children).toHaveLength(2)

    const withActions = await mountHeader({ actions: '<i data-action>x</i>' })
    const el = withActions.element as HTMLElement
    expect(el.children).toHaveLength(3)
    expect(el.lastElementChild!.querySelector('[data-action]')).not.toBeNull()
    expect(el.firstElementChild!.getAttribute('aria-label')).toBe('common.back')
  })
})
