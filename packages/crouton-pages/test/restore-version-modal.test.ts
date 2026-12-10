// @vitest-environment happy-dom
/**
 * #5070 — the « Restaurer cette version ? » confirm shows the kept copy rendered like the
 * « Aperçu » tab: the real RestoreVersionModal.vue (compiled by vitest.config.ts) hands the
 * width-picking preview frame `contentPreviewPage(<the copy's content>)`, for TipTap JSON and
 * HTML content alike. Its children are Nuxt auto-imports, so they are stubbed here; the frame
 * itself is covered by preview-frame.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import RestoreVersionModal from '../app/components/Editor/RestoreVersionModal.vue'
import { contentPreviewPage } from '../app/utils/preview-frame'

const UModal = defineComponent({
  name: 'UModal',
  props: { open: { type: Boolean, default: false } },
  setup(p, { slots }) {
    return () => h('div', p.open ? [slots.body?.(), slots.footer?.()] : [])
  }
})
const PreviewFrame = defineComponent({
  name: 'CroutonPagesEditorPreviewFrame',
  props: { page: { type: Object, required: true }, locale: { type: String, default: undefined } },
  setup() {
    return () => h('div', { 'data-preview-frame': '' })
  }
})
const simple = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', slots.default?.()) })

const components = {
  UModal,
  UButton: simple('UButton'),
  UBadge: simple('UBadge'),
  USkeleton: simple('USkeleton'),
  CroutonPagesEditorPreviewFrame: PreviewFrame
}

beforeEach(() => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useI18n', () => ({ locale: ref('fr') }))
})

const JSON_CONTENT = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bienvenue sur notre site' }] }] })
const HTML_CONTENT = '<h1>Welkom</h1><p>Dit is een demo-pagina…</p>'

function mountConfirm(content: string, locale = 'fr') {
  return mount(RestoreVersionModal, {
    props: { open: true, state: 'ready', version: { id: 'v1', locale, content, createdAt: '2026-12-09T10:00:00Z' } },
    global: { components }
  })
}

describe('restore confirm renders the copy like the « Aperçu » tab (#5070)', () => {
  it('passes the copy\'s TipTap JSON content to the preview frame, in its language', () => {
    const wrapper = mountConfirm(JSON_CONTENT)
    const frame = wrapper.findComponent(PreviewFrame)
    expect(frame.exists()).toBe(true)
    expect(frame.props('page')).toEqual(contentPreviewPage(JSON_CONTENT))
    expect(frame.props('page')).toMatchObject({ content: JSON_CONTENT })
    expect(frame.props('locale')).toBe('fr')
  })

  it('passes HTML content through as-is — no raw markup line', () => {
    const wrapper = mountConfirm(HTML_CONTENT, 'nl')
    const frame = wrapper.findComponent(PreviewFrame)
    expect(frame.props('page')).toMatchObject({ content: HTML_CONTENT })
    expect(frame.props('locale')).toBe('nl')
    expect(wrapper.text()).not.toContain('<h1>')
  })

  it('the frame sits in a box that scrolls inside the confirm (50vh)', () => {
    const box = mountConfirm(JSON_CONTENT).find('[data-review="history-restore-preview"]')
    expect(box.classes()).toContain('max-h-[50vh]')
    expect(box.find('[data-preview-frame]').exists()).toBe(true)
  })

  it('no frame while loading or when the copy is gone', () => {
    for (const state of ['loading', 'gone']) {
      const wrapper = mount(RestoreVersionModal, { props: { open: true, state, version: null }, global: { components } })
      expect(wrapper.findComponent(PreviewFrame).exists()).toBe(false)
    }
  })
})
