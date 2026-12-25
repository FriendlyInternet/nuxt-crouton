import type { Edge } from '@vue-flow/core'

/**
 * Default z-index for edges in ephemeral mode. Vue Flow gives an edge without
 * `zIndex` a z of 0 — the same as a group node — so lines can disappear under
 * groups. 5 sits above top-level groups (0) and nested groups (+1 per level).
 */
export const EPHEMERAL_EDGE_Z_INDEX = 5

/**
 * Resolve the edges shown in ephemeral mode: exactly the caller's
 * `additionalEdges`, replaced as a whole (a new array of new objects, never
 * merged with the previous list). Fills in defaults the caller did not set —
 * `type` (the configured edge type), `zIndex` (above groups) and
 * `deletable: false` (nothing can be removed in this mode). Caller values win.
 */
export function resolveEphemeralEdges(additionalEdges: Edge[] | undefined, edgeType: string): Edge[] {
  return (additionalEdges ?? []).map(e => ({
    ...e,
    type: e.type ?? edgeType,
    zIndex: typeof e.zIndex === 'number' ? e.zIndex : EPHEMERAL_EDGE_Z_INDEX,
    deletable: e.deletable ?? false,
  }) as Edge)
}
