/**
 * #5575 T6 — a wheel inside the Breakpoints editor scrolls it, never zooms out.
 *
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

const { zoomOut } = vi.hoisted(() => ({ zoomOut: vi.fn() }))
const tree: LayoutTree = { renderer: 'panes', root: { type: 'leaf', blockId: 'a' } }

vi.mock('../../composables/useCroutonSemanticZoom', () => ({
  useCroutonSemanticZoom: () => ({
    current: ref({ level: 'breakpoints', tree, label: 'x' }),
    depth: ref(3),
    canZoomOut: ref(true),
    breadcrumb: ref([]),
    stack: ref([]),
    setCurrentTree: vi.fn(),
    zoomOut,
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

const stubs = {
  CroutonLayoutBreakpointAuthor: defineComponent({ render: () => h('div', { class: 'author-stub' }) }),
  CroutonLayoutComposeCanvas: true,
  UButton: true,
  UIcon: true,
  Transition: false,
}

describe('LayoutZoomShell (#4972) — Breakpoints level', () => {
  it('(#5575 T6) a wheel inside the Breakpoints editor does not zoom out; one outside does', () => {
    zoomOut.mockClear()
    const w = mount(LayoutZoomShell, { attachTo: document.body, global: { stubs } })
    const author = w.find('.author-stub')
    expect(author.element.parentElement!.getAttribute('data-zoom-wheel')).toBe('off')
    author.element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))
    expect(zoomOut).not.toHaveBeenCalled()
    document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))
    expect(zoomOut).toHaveBeenCalledTimes(1)
    w.unmount()
  })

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
