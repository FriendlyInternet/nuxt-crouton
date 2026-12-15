import { pageBodyText } from '../../utils/doc-text'

// Served from the docs pages themselves — the CLI workflows page (docs/content/3.generation) and
// the generated flag reference (docs/content/8.api-reference/cli.md) — not from a copy in this
// file. The hand-written copy that lived here offered a Postgres dialect the CLI refuses and listed
// flags that had drifted from the CLI, so the connector answered from it instead of the docs (#5131).
const CLI_PAGES = ['/generation/working-with-the-cli', '/api-reference/cli']

export default defineMcpResource({
  uri: 'crouton://cli-commands',
  name: 'Crouton CLI Commands Reference',
  description: 'The CLI pages: working with the CLI (add a collection to an existing app with --only, change one with --force, rollback, what one run writes, Migration deferred) and the generated reference of every command and flag',
  mimeType: 'text/markdown',
  async handler() {
    const { queryCollection } = await import('@nuxt/content/server')
    const { useEvent } = await import('nitropack/runtime')
    const event = useEvent()

    const pages = []
    for (const path of CLI_PAGES) {
      const page = await queryCollection(event, 'docs').where('path', '=', path).first()
      if (page) pages.push(page)
    }

    const text = pages.length
      ? pages.map(p => `# ${p.title}\n\n**Path:** ${p.path}\n\n${pageBodyText(p)}`).join('\n\n---\n\n')
      : 'The CLI pages could not be loaded. Use the get_page tool with path "/generation/working-with-the-cli" (workflows) or "/api-reference/cli" (every command and flag).'

    return {
      contents: [{
        uri: 'crouton://cli-commands',
        mimeType: 'text/markdown',
        text
      }]
    }
  }
})
