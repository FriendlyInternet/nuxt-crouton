// Missing texts fall back to the app's default language (#4420).
// Without this @nuxtjs/i18n uses fallbackLocale=false: a key missing in the
// current language renders as [key] and the default language is never loaded.
// @nuxtjs/i18n picks this file up automatically from the layer's `i18n/` dir.
//
// The default language comes from the PUBLIC runtime config (@nuxtjs/i18n fills
// it from `i18n.defaultLocale` = crouton.config.js `defaultLocale`). Never read
// the private `runtimeConfig.croutonI18n` here: it is undefined in the browser.
export default defineI18nConfig(() => {
  const defaultLocale = useRuntimeConfig().public.i18n?.defaultLocale
  return {
    fallbackLocale: defaultLocale || false,
    fallbackWarn: false // a fallback is now expected, don't warn on each one
  }
})
