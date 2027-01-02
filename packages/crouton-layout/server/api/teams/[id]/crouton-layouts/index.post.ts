import { createError, defineEventHandler, readBody } from 'nuxt/server'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { layoutConfigs } from '../../../../database/schema/layoutConfigs'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'

/** Default icon of a saved block when none is given. */
const DEFAULT_ICON = 'i-lucide-layout-template'
/** An Iconify class name like `i-lucide-calendar` (or `i-lucide:calendar`). */
const ICON_RE = /^i-[a-z0-9-]+(:[a-z0-9-]+)?$/

/**
 * Save a layout box as a team **saved block** (#5338).
 *
 * A saved block is a `layout_configs` row whose id starts with `saved-block-`;
 * its name is the row's `name` and its icon + description ride in
 * `tree.meta.{icon,description}` (no new table). The tree is UNTRUSTED and goes
 * through `sanitizeLayoutTree` like every other write.
 *
 * Body: `{ name, icon?, description?, tree }` → `{ id, name, icon, description }`.
 * Any invalid field → 400.
 */
export default defineEventHandler(async (event) => {
  const { team } = await resolveTeamAndCheckMembership(event)
  const body = (await readBody<Record<string, unknown>>(event)) ?? {}

  const name = readName(body.name)
  const icon = readIcon(body.icon)
  const description = readDescription(body.description)
  const clean = readTree(body.tree)

  const extra = description ? { description } : {}
  const id = `saved-block-${crypto.randomUUID()}`
  await useDB().insert(layoutConfigs).values({
    id,
    teamId: team.id,
    name,
    renderer: 'panes',
    tree: { ...clean, meta: { icon, ...extra } } as unknown as Record<string, unknown>,
  })

  return { id, name, icon, ...extra }
})

function bad(statusText: string): never {
  throw createError({ status: 400, statusText })
}

/** Trimmed, 1–80 chars. */
function readName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : ''
  if (!name || name.length > 80) bad('name required (1–80 chars)')
  return name
}

const isIcon = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && ICON_RE.test(v)

/** Absent → the default icon; else an Iconify class name of ≤ 64 chars. */
function readIcon(v: unknown): string {
  if (v === undefined || v === null) return DEFAULT_ICON
  if (!isIcon(v)) bad('invalid icon')
  return v
}

/** Optional, trimmed, ≤ 200 chars; empty → ''. */
function readDescription(v: unknown): string {
  if (typeof v === 'string') return checkedDescription(v.trim())
  if (v !== undefined && v !== null) bad('invalid description')
  return ''
}

function checkedDescription(description: string): string {
  if (description.length > 200) bad('description too long (max 200 chars)')
  return description
}

function readTree(v: unknown): LayoutTree {
  const clean = sanitizeLayoutTree(v)
  if (!clean) bad('valid layout tree required')
  return clean
}
