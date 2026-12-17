// Mock for nitropack/runtime to avoid virtual module resolution errors in tests
export const useNitroApp = () => ({
  hooks: {
    hook: () => {},
    callHook: async () => {}
  }
})

// No request context in unit tests; callers wrap useEvent() in try/catch.
export const useEvent = () => {
  throw new Error('no request context (test mock)')
}
