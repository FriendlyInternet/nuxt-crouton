/**
 * Nitro virtual module registered by module.ts when the page tools are on
 * (#4606): crouton-pages' core block registry and the layers' page-type strings
 * (English), read at build time. See `lib/pages-handler.ts` `pageCatalogVirtualSource`.
 * The block shape is `CatalogBlockDefinition` in `lib/page-catalog.ts`.
 */
declare module '#crouton-mcp-toolkit/page-catalog' {
  export const coreBlocks: Record<string, {
    type: string
    name: string
    description?: string
    category?: string
    defaultAttrs?: Record<string, unknown>
    schema?: Array<{ name: string, type: string, label?: string, description?: string, required?: boolean, options?: Array<{ label?: string, value: string }>, defaultValue?: unknown }>
  }>
  export const pageTypeMessages: Record<string, string>
}
