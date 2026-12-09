/**
 * #2599 — the Builder extends @fyit/crouton-sales (and, through it,
 * @fyit/crouton-printing), so its migrations must create every sales, sync and
 * printing table. An order fails without the print tables: checkout writes print
 * queues (generateAndInsertPrintQueues in the orders POST route).
 *
 * Reads the real committed migration SQL — the files `wrangler d1 migrations
 * apply` runs on the preview/staging database.
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve(__dirname, '../server/db/migrations/sqlite')
const sql = readdirSync(dir).filter(f => f.endsWith('.sql')).map(f => readFileSync(resolve(dir, f), 'utf8')).join('\n')

const TABLES = [
  'print_jobs', 'print_transports', 'printers',
  'sales_categories', 'sales_clients', 'sales_events', 'sales_eventsettings', 'sales_kdsbumps',
  'sales_locations', 'sales_orderitems', 'sales_orders', 'sales_printers', 'sales_printqueues',
  'sales_products',
  'sales_sync_conflicts', 'sales_sync_outbox', 'sales_sync_pull_state', 'sales_sync_status', 'sales_sync_tombstones',
]

describe('Builder migrations create the sales tables (#2599)', () => {
  // covers: T3
  it.each(TABLES)('creates `%s`', (table) => {
    expect(sql).toContain(`CREATE TABLE \`${table}\``)
  })
})
