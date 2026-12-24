import generated from './app-urls.generated.json'

// Staging URL per app, discovered from every apps/*|pocs/* deploy.config.json by
// scripts/gen-app-urls.mjs (run before each build). Don't hand-edit the JSON.
const configs = generated as Record<string, {
  stagingUrl?: string
  reviewLogin?: boolean
  dir?: 'apps' | 'pocs'
  reviewTeam?: string
  blockPreview?: boolean
}>

export interface AppTarget { stagingUrl: string | null, hasSignIn: boolean }

// null = unknown app. hasSignIn is false when the app opted out (reviewLogin: false).
export function appTargetFor(app: string): AppTarget | null {
  const cfg = Object.hasOwn(configs, app) ? configs[app] : undefined
  if (!cfg) return null
  return { stagingUrl: cfg.stagingUrl ?? null, hasSignIn: cfg.reviewLogin !== false }
}

export interface BlockSite { folder: string, dir: 'apps' | 'pocs', team: string }

// The site a block ask builds in (#5698): its folder and review team, or null when the app is
// unknown or cannot show /admin/<team>/block-preview/<id>. The team is the generated value as is —
// the rule lives only in scripts/review-team.mjs, so no fallback here.
export function siteFor(app: string): BlockSite | null {
  const cfg = Object.hasOwn(configs, app) ? configs[app] : undefined
  if (!cfg?.blockPreview || !cfg.reviewTeam || !cfg.dir) return null
  return { folder: `${cfg.dir}/${app}`, dir: cfg.dir, team: cfg.reviewTeam }
}

/** Names of the sites that can show a block preview, sorted (for the refusal text). */
export function blockPreviewApps(): string[] {
  return Object.keys(configs).filter(name => configs[name]!.blockPreview).sort()
}

export function stagingUrlFor(app: string): string | null {
  const t = appTargetFor(app)
  return t?.hasSignIn ? t.stagingUrl : null
}
