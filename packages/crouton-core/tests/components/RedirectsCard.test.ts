import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { CROUTON_ITEM_ACTION_KEY } from '../../app/types/table'

// The SFC relies on Nuxt auto-imports
Object.assign(globalThis, {
  useCrouton: () => ({ open: vi.fn() })
})

const stubs = {
  UBadge: { template: '<span class="badge"><slot /></span>' },
  CroutonBoolean: { props: ['value'], template: '<span class="bool">{{ String(value) }}</span>' },
  CroutonItemButtonsMini: {
    emits: ['update', 'delete'],
    template: '<div><button class="edit" @click="$emit(\'update\')" /><button class="del" @click="$emit(\'delete\')" /></div>'
  }
}

const item = { id: 'r1', fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true }

describe('RedirectsCard', () => {
  // covers: T2
  it('shows from → to, the status code and active, and edit calls the item action', async () => {
    const itemAction = vi.fn()
    const RedirectsCard = (await import('../../app/components/RedirectsCard.vue')).default
    const w = mount(RedirectsCard, {
      props: { item, layout: 'list', collection: 'croutonRedirects' },
      global: { stubs, provide: { [CROUTON_ITEM_ACTION_KEY as symbol]: itemAction } }
    })
    const text = w.text()
    expect(text).toContain('/old')
    expect(text).toContain('→')
    expect(text).toContain('/new')
    expect(text.indexOf('/old')).toBeLessThan(text.indexOf('/new'))
    expect(w.find('.badge').text()).toBe('301')
    expect(w.find('.bool').text()).toBe('true')
    await w.find('.edit').trigger('click')
    expect(itemAction).toHaveBeenCalledWith('update', ['r1'])
  })

  // covers: T2
  it('hides the edit/delete buttons when stateless', async () => {
    const RedirectsCard = (await import('../../app/components/RedirectsCard.vue')).default
    const w = mount(RedirectsCard, {
      props: { item, layout: 'list', collection: 'croutonRedirects', stateless: true },
      global: { stubs }
    })
    expect(w.find('.edit').exists()).toBe(false)
  })
})
