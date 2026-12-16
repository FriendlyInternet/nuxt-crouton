import { docsPagesText } from '../../utils/docs-pages'

// Served from the Getting started pages themselves (docs/content/1.getting-started), not from a
// copy in this file. The hand-written copy that lived here described a `nuxt-crouton` package
// and YAML schemas that never existed, so the connector answered from it instead of the docs (#3168).
// Exact paths, so the empty section stub is never served first (#5358).
const PATHS = ['/getting-started', '/getting-started/quick-start', '/getting-started/installation', '/getting-started/first-collection']

export default defineMcpResource({
  uri: 'crouton://getting-started',
  name: 'Crouton Getting Started Guide',
  description: 'The Getting started pages: what Crouton is, installation (crouton init or an existing app, crouton add), and generating a first collection',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(PATHS)
      || 'The Getting started pages could not be loaded. Use the get_page tool with path "/getting-started/first-collection".'

    return {
      contents: [{
        uri: 'crouton://getting-started',
        mimeType: 'text/markdown',
        text
      }]
    }
  }
})
