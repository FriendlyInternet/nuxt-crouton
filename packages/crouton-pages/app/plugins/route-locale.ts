/**
 * Sets the i18n locale from the address's `[locale]` param (#4417).
 *
 * crouton runs @nuxtjs/i18n with `no_prefix` (the language sits after the
 * team: `/acme/nl/about`), so i18n starts every request in the default
 * locale. The page used to switch later, inside its own setup — after the
 * layout had fetched the menu and after the SEO module had written
 * `<html lang>` — so the server HTML came out in the default language.
 *
 * - **Server, at startup:** i18n's `i18n:beforeLocaleSwitch` hook lets us
 *   replace the initial locale before anything renders. Gated to the one
 *   startup call per request: under `no_prefix` i18n never clears its
 *   `initialSetup` flag, so a hook gated on that alone would also override
 *   later switches. The client needs no hook — on hydration i18n takes the
 *   server's resolved locale from the payload.
 * - **Client navigation** (`/acme/fr/…` → `/acme/nl/…`): a global route
 *   middleware switches before the new page renders. It does nothing when
 *   the locale already matches (first render, hydration).
 *
 * `enforce: 'pre'` registers the hook before i18n's own startup plugin
 * (`i18n:plugin:route-locale-detect`) calls it. `$i18n` does not exist yet
 * when this plugin runs, so it is read only inside the callbacks.
 */
import { localeFromRoute } from '../utils/route-locale'

interface I18nLike {
  locale: { value: string }
  localeCodes: { value: string[] }
  setLocale: (code: string) => Promise<void>
}

export default defineNuxtPlugin({
  name: 'crouton-pages:route-locale',
  enforce: 'pre',
  setup(nuxtApp) {
    const i18n = () => nuxtApp.$i18n as unknown as I18nLike

    if (import.meta.server) {
      let decided = false
      nuxtApp.hook('i18n:beforeLocaleSwitch', (data) => {
        if (decided || !data.initialSetup) return
        decided = true
        const code = localeFromRoute(nuxtApp.$router.currentRoute.value.params, i18n().localeCodes.value)
        // Mutate, never return: i18n warns on a returned override
        // `code` is one of the configured locale codes (localeFromRoute checks it)
        if (code) data.newLocale = code as typeof data.newLocale
      })
    }

    addRouteMiddleware('crouton-pages-route-locale', async (to) => {
      const code = localeFromRoute(to.params, i18n().localeCodes.value)
      if (code && code !== i18n().locale.value) await i18n().setLocale(code)
    }, { global: true })
  }
})
