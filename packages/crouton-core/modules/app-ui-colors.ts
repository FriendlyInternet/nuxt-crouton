import { join } from 'node:path'
import { addTemplate, addTypeTemplate, defineNuxtModule, findPath } from '@nuxt/kit'

/**
 * Build-time copy of the root app's own `app.config` `ui.colors` (#6063).
 *
 * crouton-admin's team theme falls back to these colours when a team saved
 * none, instead of overwriting the app's choice with emerald/slate. Only the
 * root app's file counts (`<srcDir>/app.config`) — layer app.configs, Nuxt UI
 * defaults and inline `appConfig` in nuxt.config are deliberately ignored.
 */

export const APP_UI_COLORS_TEMPLATE = 'crouton-app-ui-colors.mjs'

/** Render the template source for the root app.config path (or null when it has none). */
export function renderAppUiColors(configPath: string | null): string {
  if (!configPath) {
    return 'export const appUiColors = {}\nexport default appUiColors\n'
  }
  return [
    `import appConfig from ${JSON.stringify(configPath)}`,
    'export const appUiColors = { ...appConfig?.ui?.colors }',
    'export default appUiColors',
    ''
  ].join('\n')
}

export default defineNuxtModule({
  meta: { name: 'crouton-core:app-ui-colors' },
  async setup (_options, nuxt) {
    const file = await findPath(join(nuxt.options.srcDir, 'app.config'))

    addTemplate({
      filename: APP_UI_COLORS_TEMPLATE,
      write: true,
      getContents: () => renderAppUiColors(file ?? null)
    })
    addTypeTemplate({
      filename: 'types/crouton-app-ui-colors.d.ts',
      getContents: () => [
        `declare module '#build/${APP_UI_COLORS_TEMPLATE}' {`,
        '  export const appUiColors: { primary?: string; neutral?: string; [k: string]: string | undefined }',
        '  export default appUiColors',
        '}',
        ''
      ].join('\n')
    })
  }
})
