import { pageBodyText } from '../../utils/doc-text'

// Served from docs/content/10.guides/1.troubleshooting.md, not a hand-written copy (#5326).
export default defineMcpResource({
  uri: 'crouton://troubleshooting',
  name: 'Crouton Troubleshooting Guide',
  description: 'The Troubleshooting page: page not found (404), a saved row not in the list, an API call answering 404, a field colliding with a system field, missing styles, type errors after generating, untranslated fields',
  mimeType: 'text/markdown',
  async handler() {
    const { queryCollection } = await import('@nuxt/content/server')
    const { useEvent } = await import('nitropack/runtime')

    const page = await queryCollection(useEvent(), 'docs')
      .where('path', '=', '/guides/troubleshooting')
      .first()

    const text = page
      ? `# ${page.title}\n\n**Path:** ${page.path}\n\n${pageBodyText(page)}`
      : 'The Troubleshooting page could not be loaded. Use the get_page tool with path "/guides/troubleshooting".'

    return {
      contents: [{ uri: 'crouton://troubleshooting', mimeType: 'text/markdown', text }]
    }
  }
})
