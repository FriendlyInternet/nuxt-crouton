import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { CROUTON_TABS_PANEL_KEY, CROUTON_VIEWER_HEADER_KEY } from '../../app/types/table'

// Rule (#4636): a list with a create button shows "+" at every width, and there's one ☰.
const open = vi.fn()

// The SFC relies on Nuxt auto-imports
Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k }),
  useCrouton: () => ({ open }),
  useCollections: () => ({ getConfig: () => undefined })
})

const stubs = {
  UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
  UDashboardNavbar: {
    props: ['toggle', 'title'],
    template: '<nav :data-toggle="String(toggle)"><slot name="left" /><slot name="right" /></nav>'
  },
  CroutonImportButton: true,
  CroutonExportButton: true
}

async function mountHeader(provide: Record<symbol, unknown> = {}) {
  const TableHeader = (await import('../../app/components/TableHeader.vue')).default
  return mount(TableHeader, {
    props: { title: 'Redirects', collection: 'croutonRedirects', createButton: true },
    global: {
      stubs,
      provide,
      mocks: { useFormatCollections: () => ({ collectionWithCapitalSingular: (c: string) => c }) }
    }
  })
}

beforeEach(() => open.mockClear())

describe('TableHeader', () => {
  // covers: T1
  it('shows a phone title + "+" row on a standalone list, and "+" opens the create form', async () => {
    const w = await mountHeader()
    const row = w.find('.sm\\:hidden')
    expect(row.exists()).toBe(true)
    expect(row.find('h2').text()).toBe('Redirects')
    const plus = row.find('button[aria-label="common.create"]')
    expect(plus.exists()).toBe(true)
    await plus.trigger('click')
    expect(open).toHaveBeenCalledWith('create', 'croutonRedirects', [], 'slideover')
  })

  // covers: T1
  it('leaves the phone row out inside a CollectionViewer, which shows its own', async () => {
    const w = await mountHeader({ [CROUTON_VIEWER_HEADER_KEY as symbol]: true })
    expect(w.find('.sm\\:hidden').exists()).toBe(false)
    expect(w.find('.hidden.sm\\:block nav').exists()).toBe(true)
  })

  // #4641: a list's own button in #extraButtons (Translations' "Add") isn't lost on a phone
  it('renders the extraButtons slot in the phone row too', async () => {
    const TableHeader = (await import('../../app/components/TableHeader.vue')).default
    const w = mount(TableHeader, {
      props: { title: 'Translations', collection: 'translationsUi' },
      slots: { extraButtons: '<button class="extra">add</button>' },
      global: { stubs }
    })
    expect(w.find('.sm\\:hidden .extra').exists()).toBe(true)
    expect(w.find('.hidden.sm\\:block nav .extra').exists()).toBe(true)
  })

  // covers: T4
  it('drops its own ☰ inside a CroutonTabsPanel and keeps it elsewhere', async () => {
    const inPanel = await mountHeader({ [CROUTON_TABS_PANEL_KEY as symbol]: true })
    expect(inPanel.find('nav').attributes('data-toggle')).toBe('false')
    const standalone = await mountHeader()
    expect(standalone.find('nav').attributes('data-toggle')).toBe('true')
  })
})
