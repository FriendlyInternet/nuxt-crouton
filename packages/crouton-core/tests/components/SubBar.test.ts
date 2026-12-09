import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { onBeforeUnmount, onMounted, ref } from 'vue'

// #5065: `flush` bleeds out by `--crouton-panel-pad` and re-insets the content by the same
// amount; with no variable set (outside a panel or modal) it resolves to 0.
Object.assign(globalThis, { ref, onMounted, onBeforeUnmount })

async function mountBar(props: Record<string, unknown> = {}) {
  const SubBar = (await import('../../app/components/SubBar.vue')).default
  return mount(SubBar, { props, slots: { default: '<span>x</span>' } })
}

describe('CroutonSubBar flush', () => {
  it('T5: flush → negative margin and matching padding from --crouton-panel-pad', async () => {
    const w = await mountBar({ flush: true })
    const style = (w.element as HTMLElement).getAttribute('style') ?? ''
    expect(style).toContain('margin-inline: calc(var(--crouton-panel-pad, 0px) * -1)')
    expect(style).toContain('padding-inline: var(--crouton-panel-pad, 0px)')
  })

  it('T5: without flush → no margin or padding style', async () => {
    const w = await mountBar()
    const style = (w.element as HTMLElement).getAttribute('style') ?? ''
    expect(style).not.toContain('margin-inline')
    expect(style).not.toContain('padding-inline')
  })
})
