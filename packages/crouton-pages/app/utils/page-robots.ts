/**
 * Robots meta for a public page (#5383).
 *
 * A draft is only ever served to people who may edit it, but it must still
 * never be indexed: `noindex, nofollow`. A published page follows its own
 * `robots` setting.
 */
type RobotsInput = { status?: string, robots?: string | null }

const NOINDEX = 'noindex, nofollow'

/** Any one of these field values makes the page noindex. */
const NOINDEX_WHEN: ReadonlyArray<[keyof RobotsInput, string]> = [
  ['status', 'draft'],
  ['robots', 'noindex']
]

export function pageRobots(page: RobotsInput | null | undefined): string | undefined {
  const fields: RobotsInput = page ?? {}
  return NOINDEX_WHEN.some(([key, value]) => fields[key] === value) ? NOINDEX : undefined
}
