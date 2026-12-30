/**
 * A team with no saved colours gets the APP's own colours (#6063): the root
 * app.config `ui.colors` (via the `#build/crouton-app-ui-colors.mjs` template),
 * then emerald/slate — never a hard-coded slate over the app's choice. And a
 * save never sends a colour the endpoint would refuse (an app's own palette).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, nextTick, type Ref } from 'vue'
import { THEME_PRESET_REGISTRY } from '@fyit/crouton-themes/presets'

const updateAppConfig = vi.fn()
const state = new Map<string, Ref<unknown>>()
const storage = new Map<string, string>()
let teamId: Ref<string | null>
let themes: Record<string, object>
let fetchMock: ReturnType<typeof vi.fn>

const flush = () => new Promise(r => setTimeout(r, 0))
const lastColors = () => updateAppConfig.mock.calls.at(-1)?.[0]?.ui?.colors
const patchBodies = () => fetchMock.mock.calls.filter(c => c[1]?.method === 'PATCH').map(c => c[1].body)

/** Fresh composable module with the app's own colours mocked. */
async function loadWithApp(appUiColors: Record<string, string>) {
  vi.resetModules()
  vi.doMock('#imports', () => ({
    updateAppConfig: (...a: unknown[]) => updateAppConfig(...a),
    useAppConfig: () => ({})
  }))
  vi.doMock('#build/crouton-app-ui-colors.mjs', () => ({ appUiColors, default: appUiColors }))
  return import('../app/composables/useTeamTheme')
}

/** Mount useTeamTheme for a team and let its load settle. */
async function openTeam(mod: Awaited<ReturnType<typeof loadWithApp>>, id: string) {
  const api = mod.useTeamTheme()
  teamId.value = id
  await nextTick(); await flush()
  return api
}

beforeEach(() => {
  state.clear(); storage.clear(); updateAppConfig.mockClear()
  teamId = ref<string | null>(null)
  themes = {}
  fetchMock = vi.fn(async (url: string, opts?: { method?: string }) => {
    const id = url.split('/')[3]!
    if (opts?.method === 'PATCH') return {}
    return themes[id] ?? {}
  })
  vi.stubGlobal('useState', (key: string, init?: () => unknown) => {
    if (!state.has(key)) state.set(key, ref(init ? init() : undefined))
    return state.get(key)
  })
  vi.stubGlobal('useTeamContext', () => ({ teamId }))
  vi.stubGlobal('useColorMode', () => ({ preference: 'system' }))
  vi.stubGlobal('$fetch', fetchMock)
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) })
})

describe('team theme falls back to the app colours (#6063)', () => {
  it('app neutral "neutral", nothing saved → emerald + neutral', async () => {
    const mod = await loadWithApp({ neutral: 'neutral' })
    mod.applyThemeSettings({})
    expect(lastColors()).toEqual({ primary: 'emerald', neutral: 'neutral' })
  })

  it('app neutral "neutral", saved neutral slate → slate wins', async () => {
    const mod = await loadWithApp({ neutral: 'neutral' })
    mod.applyThemeSettings({ neutral: 'slate' })
    expect(lastColors()).toEqual({ primary: 'emerald', neutral: 'slate' })
  })

  it('app neutral "neutral", saved primary blue → blue with the app neutral', async () => {
    const mod = await loadWithApp({ neutral: 'neutral' })
    mod.applyThemeSettings({ primary: 'blue' })
    expect(lastColors()).toEqual({ primary: 'blue', neutral: 'neutral' })
  })

  it('app sets no colours, nothing saved → emerald + slate (as before)', async () => {
    const mod = await loadWithApp({})
    mod.applyThemeSettings({})
    expect(lastColors()).toEqual({ primary: 'emerald', neutral: 'slate' })
  })

  it('team A saved blue/stone, then team B with nothing saved → the app colours, not A\'s', async () => {
    themes = { 'team-a': { preset: 'custom', primary: 'blue', neutral: 'stone' } }
    const mod = await loadWithApp({ neutral: 'neutral' })
    await openTeam(mod, 'team-a')
    expect(lastColors()).toEqual({ primary: 'blue', neutral: 'stone' })
    teamId.value = 'team-b'
    await nextTick(); await flush()
    expect(lastColors()).toEqual({ primary: 'emerald', neutral: 'neutral' })
  })

  it('a preset theme → the same updateAppConfig call as today', async () => {
    const mod = await loadWithApp({ neutral: 'neutral' })
    mod.applyThemeSettings({ preset: 'editorial' })
    expect(updateAppConfig).toHaveBeenLastCalledWith({ ui: THEME_PRESET_REGISTRY.editorial.ui })
  })

  it('app primary "sintlukas": updateTheme and resetTheme send no primary', async () => {
    const mod = await loadWithApp({ primary: 'sintlukas' })
    const api = await openTeam(mod, 'team-a')

    await api.updateTheme({ allowUserThemes: false, primary: 'sintlukas' as any, neutral: 'slate' })
    await api.resetTheme()

    const [update, reset] = patchBodies()
    expect(update).toEqual({ allowUserThemes: false, neutral: 'slate' })
    expect(reset).not.toHaveProperty('primary')
    expect(reset).toEqual({ preset: 'custom', neutral: 'slate', radius: 0.25 })
  })
})
