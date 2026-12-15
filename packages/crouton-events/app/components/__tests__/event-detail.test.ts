// @vitest-environment happy-dom
/**
 * #5100 T3 — the change detail's "Who" line names the AI app for a row a Claude
 * connection saved ("Anna · ✧ via Claude Code") and shows only the person otherwise.
 * The real CroutonEventDetail is mounted; the Nuxt auto-imports it uses are stubbed as
 * globals (no Nuxt app in a unit test), the display helpers are the real ones, and the
 * Nuxt UI parts render only what the component wires to them (UModal renders `#body`).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import en from '../../../i18n/locales/en.json'
import CroutonEventDetail from '../CroutonEventDetail.vue'
import { agentLabel, eventCollectionLabel, eventItemTitle, formatRelativeTime } from '../../utils/event-display'
import type { CroutonEvent } from '../../types/events'

function translate(key: string, params?: Record<string, unknown>): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], en)
  if (typeof value !== 'string') return key
  return value.split(' | ')[0]!.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? ''))
}

const UModal = defineComponent({
  name: 'UModal',
  setup: (_p, { slots }) => () => h('div', { 'data-modal': '' }, slots.body?.())
})
const empty = (name: string) => defineComponent({ name, setup: () => () => h('span') })

const components = {
  UModal,
  UBadge: empty('UBadge'),
  UIcon: empty('UIcon'),
  UButton: empty('UButton'),
  USeparator: empty('USeparator'),
  CroutonEventChangesTable: empty('CroutonEventChangesTable')
}

const event = (extra: Partial<CroutonEvent> = {}): CroutonEvent => ({
  id: 'e1',
  timestamp: '2026-12-01T10:00:00Z',
  operation: 'update',
  collectionName: 'pagesPages',
  itemId: 'p1',
  userId: 'u1',
  userName: 'Anna',
  changes: [],
  ...extra
})

beforeEach(() => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useI18n', () => ({ t: translate, locale: ref('en') }))
  vi.stubGlobal('useAppConfig', () => ({ croutonCollections: {} }))
  vi.stubGlobal('useNotify', () => ({ info: vi.fn() }))
  vi.stubGlobal('eventCollectionLabel', eventCollectionLabel)
  vi.stubGlobal('eventItemTitle', eventItemTitle)
  vi.stubGlobal('formatRelativeTime', formatRelativeTime)
  vi.stubGlobal('agentLabel', agentLabel)
})

/** The text of the "Who" `<dd>` (the `<dt>` labelled "Who"). */
function whoLine(e: CroutonEvent): string {
  const wrapper = mount(CroutonEventDetail, { props: { modelValue: true, event: e }, global: { components } })
  const term = wrapper.findAll('dt').find(dt => dt.text() === en.events.detail.who)
  expect(term).toBeDefined()
  return term!.element.nextElementSibling!.textContent!.replace(/\s+/g, ' ').trim()
}

describe('the change detail names the AI app (#5100)', () => {
  // covers: T3
  it('a Claude row: the Who line shows "Anna" and "via Claude Code"', () => {
    const text = whoLine(event({ metadata: { mutationSource: 'claude', agent: { name: 'Claude Code' } } }))
    expect(text).toContain('Anna')
    expect(text).toContain('· ✧ via Claude Code')
  })

  // covers: T3
  it('a normal row: the Who line shows only "Anna", no "via"', () => {
    const text = whoLine(event({ metadata: { mutationSource: 'server' } }))
    expect(text).toBe('Anna')
  })
})
