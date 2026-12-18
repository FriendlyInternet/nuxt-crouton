import { z } from 'zod'
import { withLeadingSlash } from 'ufo'
import { pageBodyText } from '../../utils/doc-text'

export default defineMcpTool({
  name: 'get_page',
  description: 'Get the full content of a specific documentation page by path. Use this after search_docs to get detailed content.',
  inputSchema: {
    path: z.string().describe('The documentation path (e.g., "/getting-started/first-collection", "/generation/schema-format", "/api-reference/field-types")')
  },
  async handler({ path }) {
    const { queryCollection } = await import('@nuxt/content/server')
    const { useEvent } = await import('nitropack/runtime')

    // Exact match (#5458): a "contains" match returned a child page for a section path.
    // Content's .path() strips a trailing slash, so "/fundamentals/" and "fundamentals" both resolve.
    const normalizedPath = withLeadingSlash(path)

    const doc = await queryCollection(useEvent(), 'docs').path(normalizedPath).first()

    if (!doc) {
      return {
        content: [{
          type: 'text' as const,
          text: `Page not found at path "${normalizedPath}". Use search_docs or list_sections to find available pages.`
        }]
      }
    }

    const bodyText = pageBodyText(doc)

    return {
      content: [{
        type: 'text' as const,
        text: `# ${doc.title || 'Untitled'}\n\n**Path:** ${doc.path}\n**Description:** ${doc.description || 'N/A'}\n\n---\n\n${bodyText || 'Content not available in text format. Please visit the documentation website for full content.'}`
      }]
    }
  }
})
