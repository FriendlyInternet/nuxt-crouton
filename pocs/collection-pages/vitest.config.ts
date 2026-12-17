import { defineConfig } from 'vitest/config'

export default defineConfig({
  // This POC's tsconfig extends the generated .nuxt/tsconfig.json, which does not
  // exist before `nuxt prepare` (CI's plan-checks run without it); oxc would fail on it.
  oxc: { tsconfig: false },
  test: {
    include: ['layers/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
})
