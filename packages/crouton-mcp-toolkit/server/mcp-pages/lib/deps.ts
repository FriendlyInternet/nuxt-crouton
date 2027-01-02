/// <reference path="./page-catalog-virtual.d.ts" />
/**
 * The real deps for the pages tools (#3982): crouton-pages' read-only page
 * source, crouton-collab's live-room helpers and crouton-layout's placement
 * check, crouton-auth's team lookups (`team-lookup.ts`), plus the app's
 * layout-block registry, plus the page catalog (#4606: crouton-pages' core blocks
 * via the build-time virtual module, `croutonBlocks`, page types). Static imports — these packages
 * are declared optional peers, and this folder only loads with `pages: true`
 * (which the module refuses unless crouton-pages + crouton-collab are extended).
 */
import { readCollabRoomDoc, signalCollectionChange, updateCollabRoomDoc } from '@fyit/crouton-collab/server/utils/collabServerDoc'
import { createPageForMcp, getStoredPageContentForMcp, listTeamPagesForMcp, movePageForMcp, savePageContentForMcp, setHomePageForMcp, updatePageSettingsForMcp } from '@fyit/crouton-pages/server/utils/page-live-source'
import { checkLayoutForPageTools } from '@fyit/crouton-layout/app/utils/layout-join-groups'
import { newlyStacked } from '@fyit/crouton-layout/app/utils/layout-placement-check'
import type { PagesToolDeps } from './tools'
import type { PagesAccess } from './auth'
import { pagesTeamDeps } from './team-lookup'
import { pagesActivityDeps } from './activity'
import { registeredPageTypes } from './page-types'
import { buildPageCatalog, type PageCatalogAppConfig } from './page-catalog'
import { coreBlocks, pageTypeMessages } from '#crouton-mcp-toolkit/page-catalog'

export function pagesToolDeps(): PagesToolDeps {
  const appConfig = useAppConfig() as PageCatalogAppConfig & { croutonLayoutBlocks?: PagesToolDeps['registry'] }
  const registry = appConfig.croutonLayoutBlocks ?? {}
  return {
    teams: pagesTeamDeps(),
    pages: { listTeamPagesForMcp, getStoredPageContentForMcp, createPageForMcp, setHomePageForMcp, updatePageSettingsForMcp, movePageForMcp, savePageContentForMcp },
    room: {
      readCollabRoomDoc: ref => readCollabRoomDoc(ref),
      updateCollabRoomDoc: (ref, mutate, options) => updateCollabRoomDoc(ref, mutate, { presence: options?.presence })
    },
    sync: { signalCollectionChange: (teamId, collection) => signalCollectionChange(teamId, collection) },
    activity: pagesActivityDeps(),
    registry,
    // The placement check, then a block declaring `joinsStore` joins that store's group (#6011).
    checkLayout: checkLayoutForPageTools,
    // edit_page replace: blocks the change pushed below each other (#6149).
    newlyStacked: (before, after, reg) => newlyStacked(before, after, reg),
    ...siteLocales(),
    pageTypes: registeredPageTypes(appConfig),
    catalog: buildPageCatalog(appConfig, coreBlocks, pageTypeMessages)
  }
}

/** The app's default locale and its languages (crouton-i18n), for new pages and `save_page` (#5108). */
function siteLocales(): Pick<PagesToolDeps, 'defaultLocale' | 'supportedLocales'> {
  const i18n = (useRuntimeConfig() as { croutonI18n?: { defaultLocale?: string, supportedLocales?: string[] } }).croutonI18n ?? {}
  return { defaultLocale: i18n.defaultLocale || 'en', supportedLocales: i18n.supportedLocales ?? [] }
}

/** The pages access the handler middleware put on the event (undefined → refused). */
export function pagesAccess(): PagesAccess | undefined {
  return (useEvent().context as { croutonMcpPages?: PagesAccess }).croutonMcpPages
}
