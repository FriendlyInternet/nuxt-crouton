// read-since.mjs — page a GitHub REST list sorted by update time with a moving `since` (#5559, #5682).
//
// Paging continues with `since` = the last item's `updated_at`, never `page=2`: an edit during the
// read moves an item to the end and would make a page skip one. Repeats are dropped by id. A full
// page that does not move forward throws instead of looping.

export const PAGE = 100

/**
 * Every item of the list, read from `since` on.
 * @param {{ path: (since: string) => string, since: string, gh: (path: string) => any }} opts
 *   `path(since)` builds the request path (must ask for `per_page=100`); `gh(path)` returns one parsed page.
 * @returns {Promise<{ items: any[], calls: number }>}
 */
export async function readSince({ path, since, gh }) {
  const byId = new Map()
  let calls = 0
  for (;;) {
    const page = await gh(path(since))
    calls++
    if (!Array.isArray(page)) throw new Error(`unexpected response at ${since}`)
    let added = 0
    for (const c of page) if (!byId.has(c.id)) { byId.set(c.id, c); added++ }
    if (page.length < PAGE) break
    const last = page[page.length - 1].updated_at
    if (last === since && added === 0) throw new Error(`page did not move forward at ${since}`)
    since = last
  }
  return { items: [...byId.values()], calls }
}
