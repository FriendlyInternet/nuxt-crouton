/**
 * #6094 (T3, T4) — « Délier de cette page » in a saved block's settings.
 *
 * The approved plan runs T3 and T4 as `npx vitest run app/components/__tests__/Layout.unlink.test.ts`.
 * The cases themselves live next to « Retirer » in `Layout.remove-in-settings.test.ts` (they share
 * its mount harness — review feedback on PR #6105); this entry loads that file so the plan's
 * command runs them (and the rest of that file, which must stay green too).
 */
import { ref } from 'vue'
import { vi } from 'vitest'

// Same media-query stub as the file below (the settings sheet on a laptop screen, #5546),
// declared here too so it is hoisted in this entry before anything imports Layout.vue.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})

await import('./Layout.remove-in-settings.test')
