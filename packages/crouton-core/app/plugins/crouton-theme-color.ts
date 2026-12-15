import { darkFallbackFor, nudgeFixedFrame, themeColorFor } from '../utils/theme-color'

/**
 * Keep Safari's bar tint in step with the colour mode (#5199).
 *
 * Server: two media-keyed `theme-color` metas cover the first paint.
 * Client: after every colour-mode switch (and once on load) write one
 * `theme-color` from the page's real computed background plus a matching
 * `color-scheme` meta, then nudge the fixed admin frame so Safari 26 re-samples it.
 */
export default defineNuxtPlugin(() => {
  const appConfig = useAppConfig() as { ui?: { colors?: { neutral?: string } } }
  const dark = darkFallbackFor(appConfig.ui?.colors?.neutral)

  const entry = useHead({
    meta: [
      { key: 'theme-color-light', name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' },
      { key: 'theme-color-dark', name: 'theme-color', content: dark, media: '(prefers-color-scheme: dark)' }
    ]
  })

  if (import.meta.server) return

  const colorMode = useColorMode()
  let first = true
  watch(() => colorMode.value, () => {
    const initial = first
    first = false
    nextTick(() => {
      requestAnimationFrame(() => {
        const sync = themeColorFor(document, colorMode.value, dark)
        entry?.patch({
          meta: [
            { key: 'theme-color-light', name: 'theme-color', content: sync.themeColor },
            { key: 'color-scheme', name: 'color-scheme', content: sync.colorScheme }
          ]
        })
        if (!initial) nudgeFixedFrame(document, cb => requestAnimationFrame(cb), sync.themeColor)
      })
    })
  }, { immediate: true })
})
