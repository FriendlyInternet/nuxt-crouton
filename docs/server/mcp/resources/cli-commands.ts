import { docsPagesText } from '../../utils/docs-pages'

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
    const text = await docsPagesText(CLI_PAGES)
      || 'The CLI pages could not be loaded. Use the get_page tool with path "/generation/working-with-the-cli" (workflows) or "/api-reference/cli" (every command and flag).'

    return {
      contents: [{
        uri: 'crouton://cli-commands',
        mimeType: 'text/markdown',
        text
      }]
    }
  }
})
