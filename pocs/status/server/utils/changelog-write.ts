// The Changes list writer (#6124): reads GitHub (PRs merged to main in the last 30 days, plus one issue
// search for their linked issues' labels — two pages at most) and stores the list in KV
// `status-changelog:<team>` = `{ rows, readAt }`. Run at the end of every card sync (cards-sync-run.ts);
// GET /api/status/changelog reads only this copy. A failed label search falls back to the PR's own
// labels and stays silent; a failed PR read keeps the earlier rows, marked not ok. Never throws.
import type { Storage } from 'unstorage'
import {
  buildChangelog, changelogKey, issueLabelMap, issueSearchPath,
  type ChangelogRow, type ChangelogSnapshot, type GhIssueLabels, type GhPull
} from './changelog-core'
import { nextCopy } from './stored-copy'
import { ghFetch, type GhSource } from './github'

const REPO = 'FriendlyInternet/nuxt-crouton'

/** Linked issue number → labels, or null when the search failed (rows then use the PR's labels). */
async function readIssueLabels(gh: GhSource, pulls: GhPull[]): Promise<Map<number, string[]> | null> {
  const path1 = issueSearchPath(pulls)
  if (!path1) return null
  const page1 = await ghFetch<{ items?: GhIssueLabels[] }>(gh, path1, { fresh: true })
  const items = page1.data?.items
  if (page1.error || !Array.isArray(items)) return null
  let all = items
  if (items.length >= 100) {
    const page2 = await ghFetch<{ items?: GhIssueLabels[] }>(gh, issueSearchPath(pulls, 2)!, { fresh: true })
    if (!page2.error && Array.isArray(page2.data?.items)) all = [...items, ...page2.data!.items!]
  }
  return issueLabelMap(all)
}

export async function writeChangelog({ gh, teamId, store, now = new Date() }: {
  gh: GhSource, teamId: string, store?: Storage, now?: Date
}): Promise<void> {
  if (!store) return
  try {
    const prev = await store.getItem<ChangelogSnapshot>(changelogKey(teamId))
    const { data, error } = await ghFetch<GhPull[]>(
      gh,
      `/repos/${REPO}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`,
      { fresh: true }
    )
    let read: { rows: ChangelogRow[] | null, error: string | null }
    if (error || !Array.isArray(data)) {
      read = { rows: null, error: error ?? 'No data from GitHub' }
    } else {
      const issues = await readIssueLabels(gh, data)
      read = { rows: buildChangelog(data, now, 30, issues), error: null }
    }
    await store.setItem(changelogKey(teamId), nextCopy(prev ?? null, read, now.toISOString()))
  } catch (e) {
    console.error('[changelog-write]', e)
  }
}
