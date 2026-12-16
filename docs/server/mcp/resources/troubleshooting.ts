import { docsPagesText } from '../../utils/docs-pages'

// Served from docs/content/10.guides/1.troubleshooting.md, not a hand-written copy (#5326).
export default defineMcpResource({
  uri: 'crouton://troubleshooting',
  name: 'Crouton Troubleshooting Guide',
  description: 'The Troubleshooting page: page not found (404), a saved row not in the list, an API call answering 404, a field colliding with a system field, missing styles, type errors after generating, untranslated fields',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(['/guides/troubleshooting'])
      || 'The Troubleshooting page could not be loaded. Use the get_page tool with path "/guides/troubleshooting".'

    return {
      contents: [{ uri: 'crouton://troubleshooting', mimeType: 'text/markdown', text }]
    }
  }
})
