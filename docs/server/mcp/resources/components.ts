import { docsPagesText } from '../../utils/docs-pages'

// Served from the generated components reference (docs/content/8.api-reference/components.md), not
// from a copy in this file. The hand-written copy that lived here named twelve components that no
// package ships (#5358).
const PATHS = ['/api-reference/components']

export default defineMcpResource({
  uri: 'crouton://components',
  name: 'Crouton Components Reference',
  description: 'Every crouton-core component and its props (the generated API reference page)',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(PATHS)
      || 'The components page could not be loaded. Use the get_page tool with path "/api-reference/components".'

    return {
      contents: [{ uri: 'crouton://components', mimeType: 'text/markdown', text }]
    }
  }
})
