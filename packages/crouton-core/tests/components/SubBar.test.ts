import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

// #5065: `flush` bleeds out by `--crouton-panel-pad` and re-insets the content by the same
// amount; with no variable set (outside a panel or modal) it resolves to 0.
Object.assign(globalThis, { ref, computed, onMounted, onBeforeUnmount })

async function mountBar(props: Record<string, unknown> = {}) {
  const SubBar = (await import('../../app/components/SubBar.vue')).default
  return mount(SubBar, { props, slots: { default: '<span>x</span>' } })
}

describe('CroutonSubBar flush', () => {
  it('T5: flush → negative margin on the root, matching padding on the inner slot wrapper', async () => {
    const w = await mountBar({ flush: true })
    const style = (w.element as HTMLElement).getAttribute('style') ?? ''
    expect(style).toContain('margin-inline: calc(var(--crouton-panel-pad, 0px) * -1)')
    // #5065: no inline padding on the root — it would sit outside a scrolling tab list.
    expect(style).not.toContain('padding-inline')
    expect(w.find('[data-subbar-inner]').attributes('style') ?? '').toContain('padding-inline: var(--crouton-panel-pad, 0px)')
  })

  it('#5065: flush + contentInset false → no inline padding anywhere (the slot insets itself)', async () => {
    const w = await mountBar({ flush: true, contentInset: false })
    expect((w.element as HTMLElement).getAttribute('style') ?? '').not.toContain('padding-inline')
    expect(w.find('[data-subbar-inner]').attributes('style') ?? '').not.toContain('padding-inline')
  })

  it('T5: without flush → no margin or padding style', async () => {
    const w = await mountBar()
    const style = (w.element as HTMLElement).getAttribute('style') ?? ''
    expect(style).not.toContain('margin-inline')
    expect(style).not.toContain('padding-inline')
    expect(style).not.toContain('margin-top')
    expect(w.find('[data-subbar-inner]').attributes('style') ?? '').not.toContain('padding-inline')
  })

  it('flush → negative top margin so there is no gap above the strip', async () => {
    const w = await mountBar({ flush: true })
    const style = (w.element as HTMLElement).getAttribute('style') ?? ''
    expect(style).toContain('margin-top: calc(var(--crouton-panel-pad, 0px) * -1)')
  })

  it('pinned + flush → sticks at the negative pad instead of top-0', async () => {
    const w = await mountBar({ flush: true, sticky: true })
    const el = w.element as HTMLElement
    expect(el.getAttribute('style') ?? '').toContain('top: calc(var(--crouton-panel-pad, 0px) * -1)')
    expect(el.classList.contains('sticky')).toBe(true)
    expect(el.classList.contains('top-0')).toBe(false)
  })

  it('pinned without flush → still top-0, no inline top', async () => {
    const w = await mountBar({ sticky: true })
    const el = w.element as HTMLElement
    expect(el.classList.contains('top-0')).toBe(true)
    expect(el.getAttribute('style') ?? '').not.toContain('top:')
  })
})

// #5065: auto-hide only comes back after the user scrolls UP at least 48px in one go.
describe('CroutonSubBar auto-hide reveal leeway', () => {
  async function setup() {
    const scroller = document.createElement('div')
    document.body.appendChild(scroller)
    let y = 0
    Object.defineProperty(scroller, 'scrollTop', { get: () => y, configurable: true })
    const SubBar = (await import('../../app/components/SubBar.vue')).default
    const w = mount(SubBar, { props: { autoHide: true }, attachTo: scroller })
    const scrollTo = async (next: number) => {
      y = next
      scroller.dispatchEvent(new Event('scroll'))
      await nextTick()
    }
    const isPinned = () => (w.element as HTMLElement).classList.contains('sticky')
    return { w, scrollTo, isPinned, scroller }
  }

  it('an upward scroll of 30px does not reveal', async () => {
    const { w, scrollTo, isPinned, scroller } = await setup()
    await scrollTo(400)
    await scrollTo(385)
    await scrollTo(370)
    expect(isPinned()).toBe(false)
    w.unmount(); scroller.remove()
  })

  it('an upward scroll of 60px reveals', async () => {
    const { w, scrollTo, isPinned, scroller } = await setup()
    await scrollTo(400)
    await scrollTo(370)
    await scrollTo(340)
    expect(isPinned()).toBe(true)
    w.unmount(); scroller.remove()
  })

  it('a down step in between resets the count', async () => {
    const { w, scrollTo, isPinned, scroller } = await setup()
    await scrollTo(400)
    await scrollTo(370) // up 30
    await scrollTo(380) // down — resets
    await scrollTo(350) // up 30 again
    expect(isPinned()).toBe(false)
    await scrollTo(320) // up 60 in one go now
    expect(isPinned()).toBe(true)
    w.unmount(); scroller.remove()
  })
})
