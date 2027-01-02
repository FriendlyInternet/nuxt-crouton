import { createError, defineEventHandler, getRouterParam, readBody, type RequestEvent } from 'nuxt/server'
import { eq, and } from 'drizzle-orm'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { layoutConfigs } from '../../../../database/schema/layoutConfigs'
import { readTeamSavedBlocks } from '../../../../utils/saved-blocks'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'

/**
 * Save a layout tree by id, scoped to the caller's team (#706, #6070).
 *
 * The tree is UNTRUSTED input. We run it through the pure `sanitizeLayoutTree`
 * shape gate on the way in — dropping stray keys / prototype pollution and
 * rejecting structurally invalid trees — and store the CLEANED tree, so a
 * malformed/hostile payload never reaches the renderer (which additionally
 * allowlists each leaf's `blockId` against the registry and sanitizes per-block
 * config at render). Defence in depth: validate on write, allowlist on render.
 *
 * Two branches:
 * - `saved-block-…` ids (#6070) REPLACE an existing saved block's tree:
 *   `requireCan('pages:edit')` (403); 400 on an invalid tree, on `breakpoints`
 *   (a saved block has one arrangement for all widths), or when the tree holds
 *   this block (directly or through other saved blocks, depth 24); 404 for an
 *   unknown id (never inserts). The row's `name` and `tree.meta` (icon,
 *   description) are kept. Last write wins.
 * - any other id (e.g. the admin page's `default`): member-level upsert.
 */

/** Same cap as the other tree walkers (`layout-saved-blocks.ts`). */
const MAX_DEPTH = 24

type Trees = ReadonlyMap<string, LayoutTree>
type Json = Record<string, unknown>

const fail = (status: number, statusText: string) => createError({ status, statusText })

/** The tree's main root plus every breakpoint root. */
const rootsOf = (tree: LayoutTree): LayoutNode[] => [tree.root, ...(tree.breakpoints ?? []).flatMap(bp => (bp.root ? [bp.root] : []))]

function refsOfNested(node: LayoutNested, out: Set<string>, depth: number): void {
  if (node.ref) out.add(node.ref)
  refsOfTree(node.layout, out, depth + 1)
}

function refsOfNode(node: LayoutNode, out: Set<string>, depth: number): void {
  if (depth > MAX_DEPTH) return
  if (node.type === 'split') node.children.forEach(child => refsOfNode(child, out, depth + 1))
  else if (node.type === 'nested') refsOfNested(node, out, depth)
}

/** Every `nested` node's `ref` in a tree, entering nested layouts and their breakpoint roots. */
function refsOfTree(tree: LayoutTree | undefined, out = new Set<string>(), depth = 0): Set<string> {
  if (tree) rootsOf(tree).forEach(root => refsOfNode(root, out, depth))
  return out
}

/** The refs one step further down, not seen before (marks them seen). */
function nextRefs(frontier: string[], trees: Trees, seen: Set<string>): string[] {
  const next = [...new Set(frontier.flatMap(ref => [...refsOfTree(trees.get(ref))]))].filter(ref => !seen.has(ref))
  next.forEach(ref => seen.add(ref))
  return next
}

/** True when `id` is reachable from `start` through the saved blocks' trees (breadth-first, depth 24). */
function reaches(id: string, start: Set<string>, trees: Trees): boolean {
  const seen = new Set(start)
  let frontier = [...start]
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
    if (frontier.includes(id)) return true
    frontier = nextRefs(frontier, trees, seen)
  }
  return frontier.includes(id)
}

/** True when `tree` holds `id`, directly or through the team's other saved blocks. */
async function holdsItself(id: string, tree: LayoutTree, teamId: string): Promise<boolean> {
  const first = refsOfTree(tree)
  if (first.size === 0 || first.has(id)) return first.has(id)
  const trees = new Map((await readTeamSavedBlocks(teamId)).map(b => [b.id, b.tree]))
  return reaches(id, first, trees)
}

/** The body's tree, cleaned; 400 when invalid. */
async function readCleanTree(event: RequestEvent): Promise<LayoutTree> {
  const body = await readBody<{ tree?: unknown }>(event)
  const tree = sanitizeLayoutTree(body?.tree)
  if (!tree) throw fail(400, 'valid layout tree required')
  return tree
}

/** A saved block's new tree: valid and with no breakpoints (`exactBreakpoints` only survives beside them). */
async function readSavedBlockTree(event: RequestEvent): Promise<LayoutTree> {
  const tree = await readCleanTree(event)
  if (tree.breakpoints) throw fail(400, 'a saved block has one arrangement for all widths')
  return tree
}

/** The new tree carrying the stored row's `meta` (icon, description), when it has one. */
function withStoredMeta(tree: LayoutTree, stored: unknown): Json {
  const meta = (stored as { meta?: unknown } | null)?.meta
  return typeof meta === 'object' && meta ? { ...tree, meta } : { ...tree }
}

async function putSavedBlock(event: RequestEvent, layoutId: string) {
  const { team } = await requireCan(event, 'pages:edit')
  const tree = await readSavedBlockTree(event)
  const db = useDB()
  const where = and(eq(layoutConfigs.id, layoutId), eq(layoutConfigs.teamId, team.id))
  const [existing] = await db.select().from(layoutConfigs).where(where).limit(1)
  if (!existing) throw fail(404, 'saved block not found')
  if (await holdsItself(layoutId, tree, team.id)) throw fail(400, 'a saved block cannot contain itself')
  await db.update(layoutConfigs).set({ tree: withStoredMeta(tree, existing.tree) }).where(where)
  return { ok: true }
}

/** Member-level upsert for any other id (the admin page's `default`). */
async function upsertLayout(event: RequestEvent, layoutId: string) {
  const { team } = await resolveTeamAndCheckMembership(event)
  const tree = (await readCleanTree(event)) as unknown as Json
  const db = useDB()
  const where = and(eq(layoutConfigs.id, layoutId), eq(layoutConfigs.teamId, team.id))
  const [existing] = await db.select().from(layoutConfigs).where(where).limit(1)

  if (existing) await db.update(layoutConfigs).set({ tree }).where(where)
  else await db.insert(layoutConfigs).values({ id: layoutId, teamId: team.id, name: 'layout', renderer: 'panes', tree })

  return { ok: true }
}

export default defineEventHandler(async (event) => {
  const layoutId = getRouterParam(event, 'layoutId', { decode: true })!
  return layoutId.startsWith('saved-block-') ? putSavedBlock(event, layoutId) : upsertLayout(event, layoutId)
})
