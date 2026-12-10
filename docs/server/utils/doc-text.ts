// Plain text of a docs page, for the MCP connector (get_page, crouton://getting-started).
// One reader, so a resource can never serve different words than the page it is about (#3168).

const BLOCK = /^(?:p|pre|li|ul|ol|blockquote|h[1-6])$/
// Shiki adds a <style> node with its theme CSS; it is not page text (#4311).
const SKIP = new Set(['style', 'script'])

// Never trims: a Shiki token's leading space or trailing newline is part of the code (#4311).
function walk(nodes: unknown[]): string {
  let text = ''
  for (const node of nodes) {
    if (typeof node === 'string') {
      text += node
      continue
    }
    if (!Array.isArray(node)) continue
    const [tag, props, ...children] = node
    if (typeof tag !== 'string' || SKIP.has(tag)) continue
    // A highlighted pre carries its raw source in props.code; fall back to its tokens.
    const code = tag === 'pre' ? (props as { code?: unknown } | null)?.code : undefined
    text += typeof code === 'string' ? code : walk(children)
    // End each block with exactly one blank line, so nested blocks (li > p) don't pile up.
    if (BLOCK.test(tag)) text = text.replace(/\n*$/, '\n\n')
  }
  return text
}

/** Content v3 minimark: a node is a string or [tag, props, ...children]. */
export function minimarkToText(nodes: unknown[]): string {
  return walk(nodes).trim()
}

/** The text of a queried page's body, or '' when it has none. */
export function pageBodyText(doc: { body?: unknown }): string {
  const value = (doc.body as { value?: unknown } | undefined)?.value
  return Array.isArray(value) ? minimarkToText(value) : ''
}
