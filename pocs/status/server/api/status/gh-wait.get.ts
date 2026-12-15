// The GitHub limit banner's data (#4909): the CI waits whose own `until` is still ahead (owner only).
// Rules in server/utils/gh-wait-core.ts (`activeWaits`); the reports arrive via POST /api/gh-wait.
import { WAIT_KEY_PREFIX, activeWaits } from '../../utils/gh-wait-core'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  try {
    const s = useStorage('kv')
    const keys = await s.getKeys(WAIT_KEY_PREFIX)
    const values = await Promise.all(keys.filter(k => k.startsWith(`${WAIT_KEY_PREFIX}:`)).map(k => s.getItem(k)))
    return { data: activeWaits(values, Date.now()), error: null }
  } catch (e) {
    return { data: { until: null, jobs: [] }, error: e instanceof Error ? e.message : String(e) }
  }
})
