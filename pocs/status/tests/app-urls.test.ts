import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script
import { discoverApps, outFile } from '../scripts/gen-app-urls.mjs'
import { siteFor, stagingUrlFor } from '../server/utils/app-urls'

// covers: T2
describe('app-urls discovery', () => {
  it('resolves gallery to its staging URL', () => {
    expect(stagingUrlFor('gallery')).toBe('https://gallery-staging.pmcp.dev')
  })

  it('returns null for unknown apps', () => {
    expect(stagingUrlFor('nope')).toBeNull()
    expect(stagingUrlFor('constructor')).toBeNull()
  })

  // covers: T4 (#5698)
  it('writes each site\'s folder, review team and block preview', () => {
    const json = JSON.parse(readFileSync(outFile, 'utf8'))
    expect(json.kdm).toMatchObject({ dir: 'apps', reviewTeam: 'kdm', blockPreview: true })
    expect(json.velo).toMatchObject({ dir: 'apps', reviewTeam: 'test1', blockPreview: true })
    expect(json['collection-pages']).toMatchObject({ dir: 'pocs', reviewTeam: 'test1', blockPreview: true })
    expect(json['booking-demo'].blockPreview).toBeUndefined()
    expect(siteFor('collection-pages')).toEqual({ folder: 'pocs/collection-pages', dir: 'pocs', team: 'test1' })
    expect(siteFor('booking-demo')).toBeNull()
    expect(siteFor('constructor')).toBeNull()
  })

  it('generated file is up to date with every deploy.config.json (run scripts/gen-app-urls.mjs)', () => {
    expect(JSON.parse(readFileSync(outFile, 'utf8'))).toEqual(discoverApps())
  })
})
