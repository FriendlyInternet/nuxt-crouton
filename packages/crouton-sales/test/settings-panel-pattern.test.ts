// @vitest-environment happy-dom
/**
 * #5175 — the kassa settings panel follows the shared panel rules: CroutonTabs
 * strip (flush) in a padded scroll box, Save in the pane header (no gear, no
 * footer bar).
 *
 * T1–T5 read the real component sources (these are template-structure rules:
 * the hosts need a whole Nuxt app to mount). T6–T7 compile and mount the real
 * SettingsSaveButton.vue (same way as crouton-bookings panel-filters-toggle):
 * UButton is a plain <button> that exposes its props as data-* attributes;
 * useT is a stubbed global.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import * as vue from 'vue'
import { defineComponent, h, type Component } from 'vue'
import { mount } from '@vue/test-utils'
import ts from 'typescript'

const wsDir = resolve(__dirname, '../app/components/EventWorkspace')
const cacheDir = resolve(__dirname, '.cache/settings-panel-pattern')
const src = (name: string) => readFileSync(join(wsDir, name), 'utf8')

/** Every `<SalesEventWorkspacePaneHeader …>…</SalesEventWorkspacePaneHeader>` (or self-closed) block. */
function paneHeaderBlocks(code: string): string[] {
  const out: string[] = []
  const re = /<SalesEventWorkspacePaneHeader\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(code))) {
    const start = m.index
    const openEnd = code.indexOf('>', start)
    if (code[openEnd - 1] === '/') {
      out.push(code.slice(start, openEnd + 1))
      continue
    }
    const close = code.indexOf('</SalesEventWorkspacePaneHeader>', openEnd)
    out.push(code.slice(start, close + '</SalesEventWorkspacePaneHeader>'.length))
  }
  return out
}

describe('SettingsTab — shared tab strip in a padded scroll box (#5175)', () => {
  const code = src('SettingsTab.vue')

  // covers: T1
  it('renders CroutonTabs with v-model="activeSection" and flush, no hand-made border-b-2 tabs', () => {
    const tabs = code.match(/<CroutonTabs\b[^>]*>/)
    expect(tabs).not.toBeNull()
    expect(tabs![0]).toContain('v-model="activeSection"')
    expect(tabs![0]).toMatch(/\bflush\b/)
    expect(code).not.toContain('border-b-2')
    // the sections carry a `value` so UTabs can match v-model
    for (const k of ['event', 'printers', 'helpers'])
      expect(code).toContain(`value: '${k}'`)
  })

  // covers: T2
  it('the tabbed scroll box is padded p-3 sm:p-4 with the matching --crouton-panel-pad', () => {
    const cls = code.match(/:class="tabbed \? '(flex-1 overflow-y-auto[^']*)'/)
    expect(cls).not.toBeNull()
    expect(cls![1]).toContain('overflow-y-auto')
    expect(cls![1]).toContain('p-3 sm:p-4')
    expect(cls![1]).toContain('[--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem]')
  })
})

describe('Hosts — no footer save bar (#5175)', () => {
  // covers: T3
  it('no EventWorkspace file uses SalesEventWorkspaceSettingsSaveBar and SettingsSaveBar.vue is gone', () => {
    expect(existsSync(join(wsDir, 'SettingsSaveBar.vue'))).toBe(false)
    for (const f of readdirSync(wsDir).filter(f => f.endsWith('.vue')))
      expect(src(f), f).not.toContain('SalesEventWorkspaceSettingsSaveBar')
  })

  // covers: T4
  it('both settings PaneHeaders in Shell.vue carry the Save button and no icon', () => {
    const settings = paneHeaderBlocks(src('Shell.vue'))
      .filter(b => b.includes(`:title="t('sales.events.settings')"`))
    expect(settings).toHaveLength(2)
    for (const b of settings) {
      expect(b).toContain('SalesEventWorkspaceSettingsSaveButton')
      expect(b).not.toMatch(/\sicon=/)
    }
    // Every settings host mounts the one shared body (no copy-pasted Suspense blocks).
    for (const f of ['Shell.vue', 'PaneHost.vue'])
      expect(src(f), f).not.toContain('<SalesEventWorkspaceSettingsTab')
    expect(src('Shell.vue').match(/<SalesEventWorkspaceSettingsPaneBody\b/g)).toHaveLength(2)
  })

  // covers: T5
  it('PaneHost: Save in the header for settings, settings body outside the padded scroll div, no settings icon', () => {
    const code = src('PaneHost.vue')
    // The header slot renders the Save button under pane === 'settings'.
    const header = paneHeaderBlocks(code)
    expect(header).toHaveLength(1)
    expect(header[0]).toMatch(/<SalesEventWorkspaceSettingsSaveButton\s+v-else-if="pane === 'settings'"/)

    // The settings body sits in its own unpadded wrapper, outside the padded scroll div.
    expect(code).toMatch(/<SalesEventWorkspaceSettingsPaneBody v-if="pane === 'settings'"[^>]*@register="settingsTab = \$event"/)
    const wrapper = src('SettingsPaneBody.vue').match(/<div class="([^"]*)">\s*<Suspense>\s*<SalesEventWorkspaceSettingsTab\b[^>]*\btabbed\b/)
    expect(wrapper).not.toBeNull()
    expect(wrapper![1]).not.toMatch(/\bp-\d/)
    const padded = code.match(/<div v-else class="flex-1 overflow-y-auto p-4 pt-2">([\s\S]*?)<\/template>/)
    expect(padded).not.toBeNull()
    expect(padded![1]).not.toContain('SettingsTab')

    const meta = code.match(/const meta = computed\(\(\) => \(\{([\s\S]*?)\}\[props\.pane/)
    expect(meta).not.toBeNull()
    const line = (k: string) => meta![1].split('\n').find(l => l.trim().startsWith(`${k}:`))
    expect(line('settings')).toBeDefined()
    expect(line('settings')).not.toContain('icon:')
    for (const k of ['orders', 'clients', 'data'])
      expect(line(k)).toContain('icon:')
  })
})

async function compile(name: string): Promise<Component> {
  const file = join(wsDir, `${name}.vue`)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const script = compileScript(descriptor, { id: `settings-panel-${name}`, inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, `${name}.mjs`)
  writeFileSync(out, js)
  return (await import(/* @vite-ignore */ out)).default
}

const UButton = defineComponent({
  props: ['icon', 'size', 'color', 'variant', 'loading', 'disabled'],
  emits: ['click'],
  setup(props, { attrs, slots, emit }) {
    return () => h('button', {
      ...attrs,
      'data-color': props.color,
      'data-variant': props.variant,
      'data-loading': String(!!props.loading),
      disabled: !!props.disabled,
      onClick: () => { if (!props.disabled) emit('click') },
    }, slots.default?.())
  },
})

let SaveButton: Component

beforeAll(async () => {
  const g = globalThis as any
  g.computed = vue.computed
  g.useT = () => ({ t: (k: string) => k })
  SaveButton = await compile('SettingsSaveButton')
})

const mountBtn = (dirty: boolean, saving: boolean) =>
  mount(SaveButton, { props: { dirty, saving }, global: { components: { UButton } } })

describe('SettingsSaveButton — header Save (#5175)', () => {
  // covers: T6
  it('grey (neutral/soft) and enabled when clean; a click still emits save', async () => {
    const w = mountBtn(false, false)
    const b = w.get('button')
    expect(b.attributes('data-color')).toBe('neutral')
    expect(b.attributes('data-variant')).toBe('soft')
    expect(b.attributes('disabled')).toBeUndefined()
    await b.trigger('click')
    expect(w.emitted('save')).toHaveLength(1)
    w.unmount()
  })

  // covers: T6
  it('green (primary/solid) when dirty; a click emits save', async () => {
    const w = mountBtn(true, false)
    const b = w.get('button')
    expect(b.attributes('data-color')).toBe('primary')
    expect(b.attributes('data-variant')).toBe('solid')
    await b.trigger('click')
    expect(w.emitted('save')).toHaveLength(1)
    w.unmount()
  })

  // covers: T6
  it('loading and disabled while saving', () => {
    const w = mountBtn(true, true)
    const b = w.get('button')
    expect(b.attributes('data-loading')).toBe('true')
    expect(b.attributes('disabled')).toBeDefined()
    w.unmount()
  })

  // covers: T6
  it('label hides on a phone (hidden sm:inline) and aria-label is the save text', () => {
    const w = mountBtn(false, false)
    const b = w.get('button')
    expect(b.attributes('aria-label')).toBe('sales.common.save')
    const span = b.get('span')
    expect(span.classes()).toEqual(expect.arrayContaining(['hidden', 'sm:inline']))
    expect(span.text()).toBe('sales.common.save')
    w.unmount()
  })

  // covers: T7
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('dirty=%s saving=%s: disabled exactly when saving, grey exactly when clean', (dirty, saving) => {
    const w = mountBtn(dirty, saving)
    const b = w.get('button')
    expect(b.attributes('disabled') !== undefined).toBe(saving)
    const grey = b.attributes('data-color') === 'neutral' && b.attributes('data-variant') === 'soft'
    expect(grey).toBe(!dirty)
    w.unmount()
  })
})
