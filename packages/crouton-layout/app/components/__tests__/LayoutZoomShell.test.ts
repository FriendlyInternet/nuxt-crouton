/**
 * #4972 P3b — the space under the zoom shell's floating breadcrumb lives on the shell's
 * Breakpoints wrapper (`pt-12`), not inside the breakpoint author, so other hosts that
 * mount the author under their own heading get no empty band.
 *
 * The shell imports its composables by relative path, so they are mocked with `vi.mock`
 * (a `vi.stubGlobal` would not reach them).
 */
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'

const tree: LayoutTree = { renderer: 'panes', root: { type: 'leaf', blockId: 'a' } }

vi.mock('../../composables/useCroutonSemanticZoom', () => ({
  useCroutonSemanticZoom: () => ({
    current: ref({ level: 'breakpoints', tree, label: 'x' }),
    depth: ref(3),
    canZoomOut: ref(true),
    breadcrumb: ref([]),
    stack: ref([]),
    setCurrentTree: vi.fn(),
    zoomOut: vi.fn(),
    zoomIntoBreakpoints: vi.fn(),
    jumpTo: vi.fn(),
    zoomIntoPage: vi.fn(),
    zoomIntoNested: vi.fn(),
  }),
}))
vi.mock('../../composables/useCroutonLayoutBlocks', () => ({
  useCroutonLayoutBlocks: () => ({ getBlock: () => undefined }),
}))

const { default: LayoutZoomShell } = await import('../LayoutZoomShell.vue')

describe('LayoutZoomShell (#4972) — Breakpoints level', () => {
  it('(#4972 P3b) the wrapper around the breakpoint author carries pt-12', () => {
    const w = mount(LayoutZoomShell, {
      global: {
        stubs: {
          CroutonLayoutBreakpointAuthor: defineComponent({ render: () => h('div', { class: 'author-stub' }) }),
          CroutonLayoutComposeCanvas: true,
          UButton: true,
          UIcon: true,
          Transition: false,
        },
      },
    })
    const author = w.find('.author-stub')
    expect(author.exists()).toBe(true)
    expect(author.element.parentElement!.classList.contains('pt-12')).toBe(true)
  })
})
