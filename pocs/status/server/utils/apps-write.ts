// The Apps and To-test list writers (#6148), modelled on changelog-write.ts. Run at the end of every card
// sync (cards-sync-run.ts), To-test after Apps (it takes the staging addresses from the Apps copy).
// - writeApps: the git tree of main + each deploy.config.json, and the open PRs + their comments (test
//   builds), all fresh → KV `status-apps:<team>` = `{ rows: StoredApp[], readAt }`.
// - writeToTest: the 30 latest closed PRs + the comments/files of merged ones with a How-to-test section
//   → KV `status-totest:<team>` = `{ rows: StoredToTest[], readAt }`.
// GET /api/status/apps and /api/status/totest read only these copies. A failed GitHub request keeps the
// earlier rows, marked not ok; a malformed config only hides that app (`readAt.problems`). Never throws.
import type { Storage } from 'unstorage'
import { appsKey, appsRead, loadLiveApps, loadPreviews, type GhGet, type StoredApp } from './live-apps-core'
import { loadToTest, totestKey, type StoredToTest } from './totest-core'
import { nextCopy, type StoredCopy } from './stored-copy'
import { ghFetch, type GhSource } from './github'

type WriteArgs = { gh: GhSource, teamId: string, store?: Storage, now?: Date }

/** Every read of these writers skips the 5-minute cache. */
const freshGet = (gh: GhSource): GhGet => path => ghFetch(gh, path, { fresh: true })

export async function writeApps({ gh, teamId, store, now = new Date() }: WriteArgs): Promise<void> {
  if (!store) return
  try {
    const prev = await store.getItem<StoredCopy<StoredApp>>(appsKey(teamId))
    const get = freshGet(gh)
    const [apps, previews] = await Promise.all([loadLiveApps(get), loadPreviews(get)])
    await store.setItem(appsKey(teamId), nextCopy(prev ?? null, appsRead(apps, previews), now.toISOString()))
  } catch (e) {
    console.error('[apps-write]', e)
  }
}

export async function writeToTest({ gh, teamId, store, now = new Date() }: WriteArgs): Promise<void> {
  if (!store) return
  try {
    const prev = await store.getItem<StoredCopy<StoredToTest>>(totestKey(teamId))
    const apps = (await store.getItem<StoredCopy<StoredApp>>(appsKey(teamId)))?.rows ?? []
    const read = await loadToTest(freshGet(gh), apps)
    await store.setItem(totestKey(teamId), nextCopy(prev ?? null, read, now.toISOString()))
  } catch (e) {
    console.error('[apps-write]', e)
  }
}
