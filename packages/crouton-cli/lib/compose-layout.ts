// compose-layout.ts — the deterministic default-layout step of the generate → POC
// pipeline (Sprint 4, #709).
//
// After collections are generated, run the SAME pure rule set the Nuxt runtime
// uses (`composeDefaultLayout` from crouton-core) to arrange them into a viable
// default layout, and write it as `crouton.layout.json` at the app root. The seed
// runner (`seed-app.ts`) upserts that tree into the `layout_configs` table, so a
// freshly seeded POC boots with a real, data-bound layout instead of a blank
// canvas — "I want a booking app" ends laid out.
//
// The layout is DATA (a `layout_configs` tree), not generated `.vue`: it
// round-trips through `CroutonLayout` and the UI sign-off loop can regenerate it.
import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import { toCase, toLayerCamelCase } from './utils/helpers.ts'
import { composeDefaultLayout, type ComposeCollectionInput } from '@fyit/crouton-layout/app/utils/layout-compose'
// Layout TYPES intentionally stay in crouton-core (shared contract); only the
// implementation moved to @fyit/crouton-layout (#751).
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'

/**
 * The block sizing contracts the placer reads. The CLI has no live `app.config`
 * at generate time, so we mirror the real registries here. Keep in sync with
 * `crouton-core/app/app.config.ts` and `crouton-bookings/app/app.config.ts`.
 */
const CORE_BLOCKS: CroutonLayoutBlockRegistry = {
  'collection-list': {
    id: 'collection-list', name: 'List', description: '', icon: 'i-lucide-list',
    component: 'CroutonLayoutCollection', minWidth: 260, defaultSize: 34,
  },
  'entity-form': {
    id: 'entity-form', name: 'Form', description: '', icon: 'i-lucide-square-pen',
    component: 'CroutonLayoutForm', minWidth: 320, defaultSize: 50,
  },
}
const BOOKINGS_BLOCKS: CroutonLayoutBlockRegistry = {
  'bookings-calendar': {
    id: 'bookings-calendar', name: 'Calendar', description: '', icon: 'i-lucide-calendar',
    component: 'CroutonBookingsLayoutCalendar', minWidth: 520, defaultSize: 65,
  },
}

/** The collection's registry key, e.g. `bookingsBookings` (matches the generated composable/config). */
export function registryKeyFor(layer: string, collection: string): string {
  return `${toLayerCamelCase(layer)}${toCase(collection).pascalCasePlural}`
}

/** Is the bookings package in play (the app extends it, or a collection landed in the `bookings` layer)? */
function bookingsEnabled(
  packages: string[] | undefined,
  collections: GeneratedCollection[],
): boolean {
  if (packages?.includes('crouton-bookings')) return true
  return collections.some(c => c.layer === 'bookings')
}

/** Does this collection carry the bookings calendar (so the placer picks calendar-primary)? */
function isCalendarCollection(c: GeneratedCollection): boolean {
  return c.layer === 'bookings' && /booking/i.test(c.name)
}

export interface GeneratedCollection {
  name: string
  layer: string
}

/**
 * Every collection the config generates, in config order (#5104) — not just the
 * ones this run touched. `--only X` must not shrink the layout to one pane, so
 * `_onlyCollection` is ignored on purpose. Mirrors `generateConfigEntry`: a
 * collection with no `fieldsFile` is never generated, so it stays out.
 */
export function layoutCollectionsFromConfig(config: Record<string, any>): GeneratedCollection[] {
  const { targets, collections } = config ?? {}
  if (!Array.isArray(targets) || !Array.isArray(collections)) return []

  const withFields = new Set<string>(collections.filter(c => c?.fieldsFile).map(c => c.name))
  const candidates = targets.flatMap(targetEntries).filter(c => withFields.has(c.name))
  return dedupeByLayerName(candidates)
}

/** One target's collections as `{ name, layer }` (malformed targets yield nothing). */
function targetEntries({ layer, collections }: { layer?: string; collections?: unknown }): GeneratedCollection[] {
  if (!layer || !Array.isArray(collections)) return []
  return collections.filter(isString).map(name => ({ name, layer }))
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

/** Keep the first occurrence of each `layer/name`, preserving order. */
function dedupeByLayerName(list: GeneratedCollection[]): GeneratedCollection[] {
  const seen = new Set<string>()
  return list.filter((c) => {
    const key = `${c.layer}/${c.name}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export interface WriteDefaultLayoutOptions {
  /** The collections just generated (name + layer). */
  allCollections: GeneratedCollection[]
  /** The crouton package ids the app extends (to detect bookings even before its collection lands). */
  packages?: string[]
  /** App directory (defaults to cwd). */
  cwd?: string
  /** Don't write — just compute (returns the chosen pattern). */
  dryRun?: boolean
  /** Output filename (default `crouton.layout.json`). */
  outFile?: string
}

export interface WriteDefaultLayoutResult {
  written: boolean
  pattern?: string
  viable?: boolean
  path?: string
  reason?: string
}

/**
 * Compose and persist the default layout tree for the generated collections.
 * Returns the chosen pattern + viability so the caller can log it.
 */
export async function writeDefaultLayout(opts: WriteDefaultLayoutOptions): Promise<WriteDefaultLayoutResult> {
  const cwd = opts.cwd ?? process.cwd()
  const collections = opts.allCollections ?? []
  if (!collections.length) return { written: false, reason: 'no-collections' }
  // Only an app that extends @fyit/crouton-layout gets a layout file (#2282; `crouton init` extends it by default, #3956).
  if (!(opts.packages ?? []).includes('crouton-layout')) return { written: false, reason: 'layout not enabled' }

  const hasBookings = bookingsEnabled(opts.packages, collections)
  const registry: CroutonLayoutBlockRegistry = {
    ...CORE_BLOCKS,
    ...(hasBookings ? BOOKINGS_BLOCKS : {}),
  }

  const composeInput: ComposeCollectionInput[] = collections.map(c => ({
    key: registryKeyFor(c.layer, c.name),
    label: toCase(c.name).pascalCasePlural,
    calendar: hasBookings && isCalendarCollection(c),
  }))

  const result = composeDefaultLayout({ collections: composeInput, registry })

  const outPath = path.resolve(cwd, opts.outFile ?? 'crouton.layout.json')
  if (opts.dryRun) {
    return { written: false, pattern: result.pattern, viable: result.viable, path: outPath, reason: 'dry-run' }
  }

  // The seed runner reads `{ id, tree }`; `pattern`/`viable` are advisory metadata.
  const payload = {
    id: 'default',
    renderer: result.tree.renderer,
    pattern: result.pattern,
    viable: result.viable,
    tree: result.tree,
  }
  await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return { written: true, pattern: result.pattern, viable: result.viable, path: outPath }
}
