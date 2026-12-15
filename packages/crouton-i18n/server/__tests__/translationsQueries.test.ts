// @vitest-environment node
/**
 * getSystemTranslationsWithTeamOverrides (#5051) — a team's saved translation must
 * come back even when there is no default (teamId IS NULL) row for that key, since
 * defaults normally live in the locale JSON, not the table. Runs the real function
 * against an in-memory SQLite table built from this package's real schema.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import * as schema from '../database/schema'
import { translationsUi } from '../database/schema'
import { getSystemTranslationsWithTeamOverrides } from '../utils/translationsQueries'

let db: ReturnType<typeof drizzle>

vi.stubGlobal('useDB', () => db)
vi.stubGlobal('createError', (opts: { status?: number, statusText?: string }) =>
  Object.assign(new Error(opts.statusText), opts))

beforeEach(async () => {
  const sqlite = new Database(':memory:')
  const statements = await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  for (const s of statements) sqlite.exec(s)
  db = drizzle(sqlite)
})

function insert(row: { teamId: string | null, keyPath: string, values: Record<string, string>, isOverrideable?: boolean }) {
  db.insert(translationsUi).values({
    userId: 'u1',
    teamId: row.teamId,
    namespace: 'ui',
    keyPath: row.keyPath,
    category: row.keyPath.split('.')[0]!,
    values: row.values,
    isOverrideable: row.isOverrideable ?? true
  }).run()
}

describe('getSystemTranslationsWithTeamOverrides (#5051)', () => {
  // covers: T1
  it('returns a team change that has no default row', async () => {
    insert({ teamId: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } })
    const rows = await getSystemTranslationsWithTeamOverrides('team-a')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      keyPath: 'table.search',
      category: 'table',
      namespace: 'ui',
      systemValues: {},
      systemId: null,
      teamValues: { nl: 'Vinden' },
      hasOverride: true
    })
    expect(rows[0].overrideId).toBeTruthy()
  })

  // covers: T2
  it('keeps that change for its language and drops it for another', async () => {
    insert({ teamId: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } })
    expect(await getSystemTranslationsWithTeamOverrides('team-a', 'nl')).toHaveLength(1)
    expect(await getSystemTranslationsWithTeamOverrides('team-a', 'fr')).toEqual([])
  })

  // covers: T3
  it('keeps teams apart: team A gets nothing, team B gets its own change', async () => {
    insert({ teamId: 'team-b', keyPath: 'table.search', values: { nl: 'Gevonden' } })
    expect(await getSystemTranslationsWithTeamOverrides('team-a')).toEqual([])
    const rows = await getSystemTranslationsWithTeamOverrides('team-b')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ teamValues: { nl: 'Gevonden' }, hasOverride: true })
  })

  // covers: T4
  it('merges a default row with the team change into one row', async () => {
    insert({ teamId: null, keyPath: 'table.search', values: { en: 'Search', nl: 'Zoeken' } })
    insert({ teamId: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } })
    const rows = await getSystemTranslationsWithTeamOverrides('team-a', 'nl')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      systemValues: { en: 'Search', nl: 'Zoeken' },
      teamValues: { nl: 'Vinden' },
      hasOverride: true
    })
    expect(rows[0].systemId).toBeTruthy()
  })

  // covers: T4
  it('hides a team change whose default row is locked', async () => {
    insert({ teamId: null, keyPath: 'table.search', values: { en: 'Search' }, isOverrideable: false })
    insert({ teamId: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } })
    expect(await getSystemTranslationsWithTeamOverrides('team-a')).toEqual([])
  })

  // covers: T4
  it('returns [] when the table does not exist', async () => {
    db = drizzle(new Database(':memory:'))
    expect(await getSystemTranslationsWithTeamOverrides('team-a')).toEqual([])
  })
})
