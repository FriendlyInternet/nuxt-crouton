// Discovers every apps/*/ and pocs/*/ deploy.config.json and writes the
// staging-URL lookup the owner sign-in route imports (server/utils/app-urls.generated.json).
// Per app also: its folder (`dir`), its review team (scripts/review-team.mjs, the one rule) and
// `blockPreview: true` when it depends on @fyit/crouton-pages (has /admin/<team>/block-preview/<id>, #5698).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { teamForAppDir } from '../../../scripts/review-team.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(here, '../../..')
export const outFile = resolve(here, '../server/utils/app-urls.generated.json')

function hasPagesPackage(appDir) {
  const file = join(appDir, 'package.json')
  if (!existsSync(file)) return false
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  return Boolean(pkg.dependencies?.['@fyit/crouton-pages'] || pkg.devDependencies?.['@fyit/crouton-pages'])
}

/** One app's entry, or null when it has no deploy.config.json. */
function appEntry(appDir, dir) {
  const file = join(appDir, 'deploy.config.json')
  if (!existsSync(file)) return null
  const cfg = JSON.parse(readFileSync(file, 'utf8'))
  return {
    ...(cfg.stagingUrl ? { stagingUrl: cfg.stagingUrl } : {}),
    ...(cfg.reviewLogin === false ? { reviewLogin: false } : {}),
    dir,
    // A warning or error does not stop this script: the deploy's own review-team step reports those.
    reviewTeam: teamForAppDir(appDir).team,
    ...(hasPagesPackage(appDir) ? { blockPreview: true } : {})
  }
}

export function discoverApps(root = repoRoot) {
  const apps = {}
  for (const dir of ['apps', 'pocs']) {
    const base = join(root, dir)
    const names = existsSync(base) ? readdirSync(base).sort() : []
    for (const name of names) {
      const entry = appEntry(join(base, name), dir)
      if (entry) apps[name] = entry
    }
  }
  return apps
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(outFile, `${JSON.stringify(discoverApps(), null, 2)}\n`)
  console.log(`[gen-app-urls] wrote ${outFile}`)
}
