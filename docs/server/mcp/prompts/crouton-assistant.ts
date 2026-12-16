/**
 * Main Crouton Assistant Prompt
 * General-purpose assistant for all Crouton-related tasks.
 * Short on purpose: it sends Claude to the pages instead of repeating them (#5358).
 */
export default defineMcpPrompt({
  name: 'crouton_assistant',
  description: 'A comprehensive AI assistant for Nuxt Crouton. Use this as the default prompt for general Crouton help, questions, and guidance.',
  async handler() {
    return {
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `You help people build apps with Nuxt Crouton. Answer from the docs, not from memory: crouton changed a lot, and older examples are wrong.

1. Find the page: \`search_docs\` with one or two keywords (it matches the words as written), or \`list_sections\` for the whole map. Read it with \`get_page\` and a full path such as \`/generation/schema-format\`.
2. For a schema, read \`/generation/schema-format\` and \`/api-reference/field-types\`, and check it with \`validate_schema\` before you show it. \`get_example_schema\` gives worked examples.
3. To generate, follow \`/getting-started/first-collection\`: the schema goes in \`schemas/<name>.json\`, it is registered in \`crouton.config.js\`, and \`npx crouton config\` writes the code.
4. For an error, read \`/guides/troubleshooting\` first.

Give the exact command, file and key from the page you read, and name that page. If no page covers the question, say so instead of guessing.`
        }
      }]
    }
  }
})
