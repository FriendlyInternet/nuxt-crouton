/**
 * useUserMenuItems — "Account settings" opens the overlay, never navigates (#3239, T2)
 *
 * Rule: opening account settings never changes the URL. So the menu item has no
 * `to` and its onSelect opens the single overlay with no tab — a phone starts on
 * the section list, desktop on Profiel (#3240) — for every caller, with no opt-in.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref, computed } from 'vue'

import { useUserMenuItems } from '../../../app/composables/useUserMenuItems'

const open = vi.fn()
const state: Record<string, unknown> = {}

vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('computed', computed)
vi.stubGlobal('useState', (key: string, init: () => unknown) => (state[key] ??= ref(init())))
vi.stubGlobal('useAuth', () => ({ user: ref({ name: 'Ada Lovelace' }), logout: vi.fn(), loading: ref(false) }))
vi.stubGlobal('useCan', () => ref(false))
vi.stubGlobal('useRouter', () => ({ push: vi.fn() }))
vi.stubGlobal('useNotify', () => ({ success: vi.fn(), error: vi.fn() }))
vi.stubGlobal('useI18n', () => ({ locale: ref('en'), setLocale: vi.fn(), locales: ref([{ code: 'en' }]) }))
vi.stubGlobal('useColorMode', () => ({ value: 'light', preference: 'light' }))
vi.stubGlobal('useAccountSettingsModal', () => ({ open, close: vi.fn() }))

describe('useUserMenuItems (T2)', () => {
  // covers: T6
  it('the Account settings item has no link and opens the overlay with no tab', () => {
    const { dropdownItems } = useUserMenuItems()
    const item = dropdownItems.value.flat().find(i => i.label === 'navigation.accountSettings')
    expect(item).toBeDefined()
    expect(item).not.toHaveProperty('to')
    expect(open).not.toHaveBeenCalled()
    ;(item!.onSelect as (e?: Event) => void)()
    expect(open).toHaveBeenCalledWith()
  })
})
