// pipeline-author.mjs — the one check for who wrote a pipeline note or PR (#4987).
// A pipeline note counts only when one of our own bots wrote it; a PR counts only when its branch
// lives in this repo. Workflow jq filters can't import this, so pipeline-author.test.mjs checks
// their bot lists match PIPELINE_BOTS.

/** Our bots: the Harness App and the workflow token. */
export const PIPELINE_BOTS = ['nuxt-harness[bot]', 'github-actions[bot]']

/** Did one of our bots write this comment? Reads the REST `user.login`. */
export const byPipelineBot = (c) => PIPELINE_BOTS.includes(String(c?.user?.login || '').toLowerCase())

/** Is this PR's branch in `repoFullName` (owner/repo)? A deleted fork has head.repo null → false. */
export const sameRepoPr = (pr, repoFullName) =>
  Boolean(pr?.head?.repo?.full_name) && pr.head.repo.full_name.toLowerCase() === String(repoFullName).toLowerCase()
