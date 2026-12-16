import { defineEventHandler } from 'h3'
import { useRuntimeConfig } from 'nitropack/runtime'
import { reviewerGuard } from '../utils/reviewerGuard'
import type { FeedbackServerConfig } from '../sinks/types'

/**
 * `GET /api/_feedback/reviewer` → `{ reviewer: boolean }` (#5307).
 *
 * The staging review client asks this before it shows the "Mode développeur" row,
 * the launcher or sends any console log. True only for a signed-in user whose
 * verified email is on the reviewer list (the same `reviewerGuard` the POST routes
 * use). Always 200; never echoes the reason. Registered only after the module's
 * enable gate, so production has no route.
 */
export default defineEventHandler(async (event) => {
  try {
    // Cast at the boundary: the monorepo resolves two h3 versions (see feedback.post.ts).
    const config = (useRuntimeConfig(event as Parameters<typeof useRuntimeConfig>[0])
      .croutonFeedback || {}) as FeedbackServerConfig
    return { reviewer: (await reviewerGuard(event, config)) === null }
  }
  catch {
    return { reviewer: false }
  }
})
