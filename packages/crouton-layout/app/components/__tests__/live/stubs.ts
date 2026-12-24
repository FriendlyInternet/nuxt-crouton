/**
 * Shared set-up for the live entries (#5627, #5628): the test blocks, the auto-imported
 * composables stubbed on `globalThis`, and the small stand-in components.
 *
 * Call `installStubs(blocks)` BEFORE the entry dynamically imports any component module,
 * so the components see the stubs when they are loaded.
 */
import { defineComponent, h, shallowRef } from 'vue'

/** Fill on both axes, so a vertical split is a splitter too. */
export const fill = { width: 'fill', height: 'fill' } as const

export interface TestBlockDef {
  id: string
  name: string
  description: string
  icon: string
  component: string
  sizing: typeof fill
  minWidth?: number
}

/** A plain test block with no `minWidth`. */
export const plainBlock = (id: string, name: string): TestBlockDef =>
  ({ id, name, description: '', icon: '', component: 'TestBlock', sizing: fill })

/** The auto-imported composables, stubbed on `globalThis`; `extra` adds more. */
export function installStubs(blocks: Record<string, TestBlockDef>, extra: Record<string, unknown> = {}): void {
  const g = globalThis as Record<string, unknown>
  g.useT = () => ({ t: (key: string) => key })
  g.useCroutonLayoutStoreRegistry = () => ({ get: () => undefined, list: () => [] })
  g.useCroutonLayoutBlocks = () => ({
    blocks: shallowRef(blocks),
    blocksList: shallowRef(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {}
  })
  g.useCrouton = () => ({ croutonStates: shallowRef([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} })
  Object.assign(g, extra)
}

/** The component every test block resolves to. */
export const testBlock = (cls = 'test-block') => defineComponent({ render: () => h('div', { class: cls }) })

/** Renders nothing; stands in for components a test does not need. */
export const Empty = defineComponent({ render: () => null })

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
