/**
 * Walk the node_modules chain the way Node resolves packages (#5536).
 *
 * Shared by the manifest loader (field types) and seed-app (package lookup), so
 * an app inside a workspace finds packages hoisted to the root's node_modules.
 */
import { existsSync, statSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { dirname, join } from 'pathe'

/** Every existing `<dir>/node_modules`, from `fromDir` up to the filesystem root, nearest first. */
export function nodeModulesChain(fromDir: string): string[] {
  const chain: string[] = []
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'node_modules')
    if (existsSync(candidate)) chain.push(candidate)
    const parent = dirname(dir)
    if (parent === dir) return chain
    dir = parent
  }
}

/**
 * True for a folder, or a link that points at a folder. pnpm installs packages as
 * links, and `Dirent.isDirectory()` is false for a link.
 */
export function isDirOrLinkToDir(parent: string, dirent: Dirent): boolean {
  if (dirent.isDirectory()) return true
  if (!dirent.isSymbolicLink()) return false
  return statSync(join(parent, dirent.name), { throwIfNoEntry: false })?.isDirectory() === true
}
