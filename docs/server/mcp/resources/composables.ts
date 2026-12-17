import { docsPagesText } from '../../utils/docs-pages'

// Served from the data operations page and the generated composables reference
// (docs/content/2.fundamentals/4.data-operations.md, docs/content/8.api-reference/composables.md),
// not from a copy in this file. The hand-written copy that lived here named twelve composables that
// no package ships and described the generated composable as a data fetcher (#5358).
const PATHS = ['/fundamentals/data-operations', '/api-reference/composables']

export default defineMcpResource({
  uri: 'crouton://composables',
  name: 'Crouton Composables Reference',
  description: 'How to read, save and refresh collection data, and every crouton-core composable (the data operations page and the generated API reference page)',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(PATHS)
      || 'The composables pages could not be loaded. Use the get_page tool with path "/fundamentals/data-operations" or "/api-reference/composables".'

    return {
      contents: [{ uri: 'crouton://composables', mimeType: 'text/markdown', text }]
    }
  }
})
