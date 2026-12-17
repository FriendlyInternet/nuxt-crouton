import { defineConfig } from 'vitest/config'

export default defineConfig({
  // tsconfig.json only extends the generated .nuxt/tsconfig.json; these tests are plain node
  // and must run without `nuxt prepare` (a fresh CI checkout has no .nuxt yet).
  oxc: { tsconfig: false },
  test: {
    include: ['layers/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
})
