// @vitest-environment node
/**
 * #6054 T7 — `readTeamSavedBlocks(teamId)` reads only this team's `saved-block-`
 * rows: another team's row with the SAME id is never used, and `default` is not a
 * saved block. Runs the real helper against a REAL in-memory SQLite
 * `layout_configs` table (as saved-blocks.test.ts does), so the team filter is real SQL.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import * as schema from '../../database/schema/layoutConfigs'
import { layoutConfigs } from '../../database/schema/layoutConfigs'
import { readTeamSavedBlocks } from '../saved-blocks'

let sqlite: InstanceType<typeof Database>
let db: ReturnType<typeof drizzle>
vi.stubGlobal('useDB', () => db)

beforeEach(async () => {
  sqlite = new Database(':memory:')
  const statements = await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  for (const s of statements) sqlite.exec(s)
  db = drizzle(sqlite)
})

const tree = (blockId: string) => ({ renderer: 'panes', root: { type: 'leaf', blockId } })

describe('T7 — another team\'s row is never used', () => {
  // covers: T7
  it('returns only this team\'s saved-block rows, even when another team has the same id', async () => {
    // The primary key is (team, id), so two teams can hold the same id.
    await db.insert(layoutConfigs).values([
      { id: 'saved-block-x', teamId: 'team-a', name: 'Mine', renderer: 'panes', tree: tree('mine') },
      { id: 'default', teamId: 'team-a', name: 'Default', renderer: 'panes', tree: tree('default') },
      { id: 'saved-block-x', teamId: 'team-b', name: 'Theirs', renderer: 'panes', tree: tree('theirs') },
    ] as never)
    const mine = await readTeamSavedBlocks('team-a')
    expect(mine.map(b => [b.id, b.name, (b.tree.root as { blockId: string }).blockId])).toEqual([['saved-block-x', 'Mine', 'mine']])
    const theirs = await readTeamSavedBlocks('team-b')
    expect(theirs.map(b => b.name)).toEqual(['Theirs'])
  })

  // covers: T6
  it('throws when the layout_configs table is missing (the page helper catches it)', async () => {
    sqlite.exec('DROP TABLE layout_configs')
    await expect(readTeamSavedBlocks('team-a')).rejects.toThrow()
  })
})
