import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The tests are plain TS; don't require `nuxt prepare`'s .nuxt/tsconfig.json — the Plan checks
  // job installs with --ignore-scripts, so it does not exist there (#5572).
  oxc: { tsconfig: false },
  test: {
    include: ['layers/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
})
