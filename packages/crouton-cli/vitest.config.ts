import { defineConfig, configDefaults } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // a leftover integration fixture folder (e.g. a generated *.api.test.ts, #4766) is never collected
    exclude: [...configDefaults.exclude, 'tests/**/.tmp-*/**'],
    environment: 'node',
    globals: false
  }
})
