/**
 * #4420 — a text missing in the current language falls back to the app's
 * default language. Runs useT() against a REAL vue-i18n instance built from
 * the layer's i18n/i18n.config.ts (not a mocked `t`), so the fallback chain
 * vue-i18n applies in production is what is under test.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { ref, computed, watch } from 'vue'
import { createI18n } from 'vue-i18n'

const stateStore: Record<string, any> = {}
let publicDefaultLocale: string | undefined = 'fr'

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('defineI18nConfig', (fn: any) => fn)
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { i18n: { defaultLocale: publicDefaultLocale } }
}))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref<string | null>(null) }))
vi.stubGlobal('useState', (key: string, init: () => any) => {
  if (!stateStore[key]) stateStore[key] = ref(init())
  return stateStore[key]
})
vi.stubGlobal('$fetch', vi.fn())

let i18nGlobal: any
vi.stubGlobal('useI18n', () => i18nGlobal)

// Imported dynamically (static imports are hoisted above the stubs, and the
// config calls the `defineI18nConfig` global at module load).
let i18nConfig: unknown
let useT: typeof import('../useT').useT
beforeAll(async () => {
  i18nConfig = (await import('../../../i18n/i18n.config')).default
  useT = (await import('../useT')).useT
})

const buildI18n = () => {
  const config = (i18nConfig as unknown as () => Record<string, any>)()
  return createI18n({
    legacy: false,
    locale: 'nl',
    ...config,
    missingWarn: false,
    messages: {
      fr: { pages: { editor: { tabEditor: 'Éditeur' } } },
      nl: { pages: { editor: {} } }
    }
    // `any`: Nuxt augments vue-i18n's locale union (en|fr|nl) and this test's
    // two-locale messages don't satisfy it — irrelevant to the runtime check.
  } as any).global
}

describe('useT — default-language fallback (#4420)', () => {
  beforeEach(() => {
    Object.keys(stateStore).forEach(key => delete stateStore[key])
    publicDefaultLocale = 'fr'
    i18nGlobal = buildI18n()
  })

  // covers: T1
  it('a key missing in the current language resolves to the default-language text', () => {
    const { t, tString } = useT()
    expect(t('pages.editor.tabEditor')).toBe('Éditeur')
    expect(tString('pages.editor.tabEditor')).toBe('Éditeur')
  })

  // covers: T2
  it('a key missing in both the current and default language renders [key]', () => {
    const { t } = useT()
    expect(t('pages.editor.nope')).toBe('[pages.editor.nope]')
  })

  // covers: T3
  it('takes the fallback language from the PUBLIC i18n.defaultLocale, false when empty', () => {
    const config = i18nConfig as unknown as () => Record<string, any>
    expect(config()).toMatchObject({ fallbackLocale: 'fr' })
    publicDefaultLocale = ''
    expect(config()).toMatchObject({ fallbackLocale: false })
    publicDefaultLocale = undefined
    expect(config()).toMatchObject({ fallbackLocale: false })
  })
})
