// Theme Switcher Composable
// Provides reactive theme switching across the entire UI
// Uses updateAppConfig() to swap Nuxt UI component styles at runtime

import { THEME_UI_CONFIGS } from '../configs/themeConfigs'
import { AVAILABLE_THEMES, type ThemeName } from '../configs/themes'

export { AVAILABLE_THEMES } from '../configs/themes'
export type { ThemeName, ThemeConfig } from '../configs/themes'

const STORAGE_KEY = 'nuxt-crouton-theme'

export function useThemeSwitcher() {
  const appConfig = useAppConfig()
  // Captured in setup scope so setTheme can pin it from event handlers (#1387).
  const colorMode = useColorMode()

  // Reactive theme state - uses useState for SSR compatibility
  const currentTheme = useState<ThemeName>('crouton-theme', () => 'default')

  // SSR-safe localStorage persistence via VueUse
  const storedTheme = useLocalStorage<ThemeName>(STORAGE_KEY, 'default')

  // Restore the stored preference AFTER hydration (onMounted), never during
  // setup: the server can't know localStorage, so a setup-time restore makes
  // the client's first render differ from the SSR HTML → hydration class
  // mismatch on every themed component (#1304). Post-mount it's a normal
  // reactive update. Idempotent across the many components calling this.
  // Guarded: plugins (themeProvider.client) call this composable outside any
  // component instance, where onMounted can't register.
  if (getCurrentInstance()) onMounted(() => {
    if (
      storedTheme.value !== currentTheme.value
      && AVAILABLE_THEMES.some(t => t.name === storedTheme.value)
    ) {
      setTheme(storedTheme.value)
    }
  })

  // Computed for current theme config
  const currentThemeConfig = computed(() =>
    AVAILABLE_THEMES.find(t => t.name === currentTheme.value) ?? AVAILABLE_THEMES[0]
  )

  // Get the variant name for Nuxt UI components.
  // 'default' returns undefined to use Nuxt UI's default variant. Every theme
  // registers NAMED variants under its class prefix (ko, minimal, kr11, bw-*),
  // and the runtime swap points defaultVariants.variant at the same name — so
  // binding :variant="variant" and plain variant-less usage render identically.
  const variant = computed(() =>
    currentTheme.value === 'default'
      ? undefined
      : currentTheme.value === 'blackandwhite' ? 'bw-solid' : currentTheme.value
  )

  // Set theme and persist
  function setTheme(theme: ThemeName) {
    currentTheme.value = theme
    storedTheme.value = theme

    // Swap Nuxt UI component styles via updateAppConfig
    // Using 'as any' because Nuxt UI's auto-generated types are complex
    // and don't match our simplified ThemeUIConfig interface
    const themeUIConfig = THEME_UI_CONFIGS[theme]
    if (themeUIConfig) {
      updateAppConfig({
        ui: themeUIConfig as any
      })
    }

    // The pill is the authority when the user switches (#1625). The team-theme
    // plugin (crouton-admin) styles via `data-theme` + an inline `--ui-radius`
    // on <html>; the pill styles via the `theme-x` body class. Those two hooks
    // don't reset each other, so a stale `data-theme` (or inline radius) left by
    // the team plugin bleeds the previous theme's tokens into the newly-picked
    // one — most visibly "default stays squared". Clear them so the body-class
    // theme is the sole source: default → no class, no attr, no inline →
    // Nuxt UI's own rounded 0.25rem.
    if (import.meta.client) {
      document.documentElement.removeAttribute('data-theme')
      document.documentElement.style.removeProperty('--ui-radius')
    }

    // The theme's designed scheme is a DEFAULT, not a lock (#1395 relaxed the
    // #1387 pin): applied only while the user has no explicit preference
    // ('system'). Every theme now carries a designed counterpart palette for
    // the other scheme, so an explicit light/dark choice always wins; adaptive
    // themes (blackandwhite, default) never touch the preference at all.
    const scheme = AVAILABLE_THEMES.find(t => t.name === theme)?.colorMode
    if (scheme && colorMode.preference === 'system') {
      colorMode.preference = scheme
    }
  }

  // Cycle through themes
  function cycleTheme() {
    const currentIndex = AVAILABLE_THEMES.findIndex(t => t.name === currentTheme.value)
    const nextIndex = (currentIndex + 1) % AVAILABLE_THEMES.length
    setTheme(AVAILABLE_THEMES[nextIndex]!.name)
  }

  // Manage body class for theme-specific CSS variables via useHead
  useHead({
    bodyAttrs: {
      class: computed(() => {
        const theme = currentTheme.value
        return theme !== 'default' ? `theme-${theme}` : ''
      })
    }
  })

  // (No setup-time updateAppConfig: the onMounted restore above applies the
  // stored theme's config post-hydration via setTheme.)

  // Get variant with theme prefix for compound variants
  // e.g., getVariant('ghost') returns 'ko-ghost' when KO theme is active and
  // 'bw-ghost' under blackandwhite (whose named-variant prefix is 'bw', not
  // the theme name). 'default' passes the base variant through unchanged.
  // Returns `any`: the concrete union of registered variant names is generated
  // per consuming app by Nuxt UI, so this composable can't name it — and a
  // plain `string` fails assignment against that union in templates.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- variant-name union is app-generated by Nuxt UI; see note above
  function getVariant(baseVariant: string = 'solid'): any {
    if (currentTheme.value === 'default') return baseVariant
    const prefix = currentTheme.value === 'blackandwhite' ? 'bw' : currentTheme.value
    return `${prefix}-${baseVariant}`
  }

  return {
    // State
    currentTheme: readonly(currentTheme),
    currentThemeConfig,
    variant,
    themes: AVAILABLE_THEMES,

    // Actions
    setTheme,
    cycleTheme,
    getVariant
  }
}