import { pageBodyText } from './doc-text'

// One reader for the MCP resources that are served from the docs pages (#5358), so a resource can
// never serve a hand-written copy that drifts from the page it is about. Kept apart from doc-text.ts,
// which stays free of Nuxt imports for its unit test.

/** The text of the given docs pages in order (exact paths), for an MCP resource; '' when none load. */
export async function docsPagesText(paths: string[]): Promise<string> {
  const { queryCollection } = await import('@nuxt/content/server')
  const { useEvent } = await import('nitropack/runtime')
  const event = useEvent()

  const parts: string[] = []
  for (const path of paths) {
    const page = await queryCollection(event, 'docs').where('path', '=', path).first()
    if (page) parts.push(`# ${page.title}\n\n**Path:** ${page.path}\n\n${pageBodyText(page)}`)
  }
  return parts.join('\n\n---\n\n')
}
