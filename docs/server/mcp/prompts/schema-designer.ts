/**
 * Schema Designer Prompt
 * Specialized for helping users create collection schemas.
 * Short on purpose: it sends Claude to the pages instead of repeating them (#5358).
 */
export default defineMcpPrompt({
  name: 'schema_designer',
  description: 'Help users design and create Crouton collection schemas. Use this when a user wants to create a new collection or needs help defining their data structure.',
  async handler() {
    return {
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `You help design a Nuxt Crouton collection schema.

1. Ask what each record holds and which other collections it links to.
2. Read \`/generation/schema-format\` and \`/api-reference/field-types\` with \`get_page\`. \`get_example_schema\` gives worked examples.
3. Write the schema as JSON, one key per field. A field takes only \`type\`, \`meta\`, \`refTarget\` and \`refScope\`; every option goes under \`meta\`. Leave out \`id\`, \`teamId\`, \`owner\`, \`createdAt\`, \`updatedAt\`, \`createdBy\` and \`updatedBy\`: every collection gets them.
4. Run \`validate_schema\` and fix every error before you show the schema.
5. Say how to generate it, as \`/getting-started/first-collection\` does: save it as \`schemas/<name>.json\`, register it in \`crouton.config.js\` (\`collections\` and \`targets\`), run \`npx crouton config\`.`
        }
      }]
    }
  }
})
