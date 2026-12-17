import { docsPagesText } from '../../utils/docs-pages'

// Served from the generated field types reference and the schema format page
// (docs/content/8.api-reference/field-types.md, docs/content/3.generation/2.schema-format.md), not
// from a copy in this file. The hand-written copy that lived here pointed at a source file that no
// longer exists, gave a Postgres-style column table and listed only nine types (#5358).
const PATHS = ['/api-reference/field-types', '/generation/schema-format']

export default defineMcpResource({
  uri: 'crouton://field-types',
  name: 'Crouton Field Types Reference',
  description: 'Every field type a crouton schema can use, and the schema format (the generated field types page and the schema format page)',
  mimeType: 'text/markdown',
  async handler() {
    const text = await docsPagesText(PATHS)
      || 'The field types pages could not be loaded. Use the get_page tool with path "/api-reference/field-types" or "/generation/schema-format".'

    return {
      contents: [{ uri: 'crouton://field-types', mimeType: 'text/markdown', text }]
    }
  }
})
