import { describe, it, expect } from 'vitest'
import { and } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { buildEventConditions, parseEventFilterQuery } from '../utils/event-filters'

const dialect = new SQLiteSyncDialect()

describe('event filters — itemId (#4933)', () => {
  // covers: T1
  it('buildEventConditions adds exactly one item_id condition, and none without itemId', () => {
    const base = buildEventConditions({ teamId: 't' })
    const without = buildEventConditions({ teamId: 't', itemId: undefined })
    const withItem = buildEventConditions({ teamId: 't', itemId: 'p1' })

    expect(without).toHaveLength(base.length)
    expect(withItem).toHaveLength(base.length + 1)

    const query = dialect.sqlToQuery(and(...withItem)!)
    expect(query.sql).toContain('item_id')
    expect(query.params).toContain('p1')
    expect(dialect.sqlToQuery(and(...without)!).sql).not.toContain('item_id')
  })

  // covers: T2
  it('parseEventFilterQuery reads itemId from the query', () => {
    expect(parseEventFilterQuery({ itemId: 'p1' }).itemId).toBe('p1')
    expect(parseEventFilterQuery({}).itemId).toBeUndefined()
  })
})
