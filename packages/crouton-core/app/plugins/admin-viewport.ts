/**
 * Admin viewport meta (#5086): `viewport-fit=cover` on the admin and
 * super-admin pages, so the page runs all the way to the screen's bottom under
 * iOS Safari's floating bar (the fill screens' fixed box is `100lvh`, see
 * assets/css/admin-doc-scroll.css) and `env(safe-area-inset-bottom)` — used by
 * the user pill and its pill space (#4571) — gets its real value.
 *
 * Other routes keep Nuxt's default. `enforce: 'pre'` runs this before the
 * normal layer plugins, so a layer that sets its own viewport meta (crouton-sales'
 * kassa: also `viewport-fit=cover`, plus `maximum-scale=1`) still wins; unhead
 * dedupes meta[name=viewport] and keeps the later entry.
 */
const ADMIN_PATH = /(^|\/)(admin|super-admin)(\/|$)/

export default defineNuxtPlugin({
  name: 'crouton-core:admin-viewport',
  enforce: 'pre',
  setup() {
    const router = useRouter()
    useHead({
      meta: [
        {
          name: 'viewport',
          content: computed(() => ADMIN_PATH.test(router.currentRoute.value.path)
            ? 'width=device-width, initial-scale=1, viewport-fit=cover'
            : 'width=device-width, initial-scale=1')
        }
      ]
    })
  }
})
