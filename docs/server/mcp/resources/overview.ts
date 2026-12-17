import { docsPagesText } from '../../utils/docs-pages'

// Served from the Getting started intro page (docs/content/1.getting-started/1.index.md), not from a
// copy in this file. The hand-written copy that lived here taught a YAML schema with a select type,
// a PUT endpoint, a useUsers composable and a generate command that the CLI does not have (#5358).
const PATHS = ['/getting-started']

export default defineMcpResource({
  uri: 'crouton://overview',
  name: 'Nuxt Crouton Overview',
  description: 'What Crouton is and is not (the Getting started intro page)',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(PATHS)
      || 'The overview page could not be loaded. Use the get_page tool with path "/getting-started/first-collection", or list_sections for the whole map.'

    return {
      contents: [{ uri: 'crouton://overview', mimeType: 'text/markdown', text }]
    }
  }
})
