import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The tests are plain TS; don't require `nuxt prepare`'s .nuxt/tsconfig.json (absent in CI plan checks).
  oxc: { tsconfig: false },
  test: {
    include: ['layers/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
})
