import { execFileSync } from 'node:child_process'

// Loop Station — the WS3 observatory view (#931). A standalone Nuxt app that only
// renders the committed epic-blocks.json, history.jsonl and the per-reviewer findings count of the newest period.
// Plain Nuxt UI, in the same style as the status app (#5601) — no crouton-core, no DB, no auth.
export default defineNuxtConfig({
  // crouton-devtools installs the in-page review overlay (feedback toolkit) on review builds —
  // PR previews must have it (#2070); production builds ship nothing (#2377).
  modules: ['@nuxt/ui', 'nuxt-charts', '@fyit/crouton-devtools'],
  compatibilityDate: '2025-07-15',
  // Nuxt 5 mode, still on Nuxt 4 (epic #5436)
  future: { compatibilityVersion: 5 },
  // Keep server auto-imports on; Nuxt 5 mode flips the default off (#5437)
  experimental: { nitroAutoImports: true },
  devtools: { enabled: false },
  devServer: { port: 3021 },
  css: ['~/assets/css/main.css'],
  // No NuxtHub here, so Nitro writes .output/server/wrangler.json itself (from wrangler.jsonc).
  // The deploy's per-PR preview rewrites that file; without it every preview failed (#2377).
  nitro: { cloudflare: { deployConfig: true, nodeCompat: true } },
  // Stage the observatory data on EVERY build path — the deploy's per-PR preview runs a bare
  // `nuxt build`, which skipped the package.json scripts' prepare step and shipped no data (#2377).
  hooks: {
    'build:before': () => { execFileSync('node', ['scripts/prepare-data.mjs'], { stdio: 'inherit' }) }
  },
  app: {
    head: {
      title: 'Loop Station — Harness Observatory',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }]
    }
  }
})
