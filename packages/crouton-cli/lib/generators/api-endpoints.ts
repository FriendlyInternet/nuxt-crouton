// API endpoint generators using @crouton/auth for team authentication
import { collectFilterFields } from '../utils/filter-fields.ts'
import { collectTeamRefFields, collectPersonRefFields } from '../utils/team-ref-fields.ts'
import { resolveSlugOptIn } from '../utils/slug-opt-in.ts'
import { withServerImports } from '../utils/server-imports.ts'

// Wire-facing body schema for the generated endpoints (#1403): accepts null on
// non-required fields. Falls back to the client fieldsSchema for older callers
// and test fixtures that don't build the server variant.
// Per-collection access declaration (`access` on the collection's entry in
// crouton.config). Absent → {} → every generated string below is unchanged.
export interface CollectionAccess {
  create?: 'member' | 'admin'
  reorder?: 'member' | 'admin'
  list?: 'team' | 'own'
  // The crouton action (`<pkg>:<verb>`) that 'admin' guards and "sees all rows"
  // ask `can()` for (#4108). Default: 'collections:manage'.
  action?: string
}

const ACCESS_VALUES: Record<string, string[]> = {
  create: ['member', 'admin'],
  reorder: ['member', 'admin'],
  list: ['team', 'own']
}

const ACTION_RE = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/
export const DEFAULT_ACCESS_ACTION = 'collections:manage'

export function resolveAccess(data: Record<string, any>): CollectionAccess {
  const access = data.collectionConfig?.access
  if (access == null) return {}
  if (typeof access !== 'object' || Array.isArray(access)) {
    throw new Error(`Invalid access declaration for "${data.plural}": expected an object like { create: 'admin', list: 'own' }`)
  }
  for (const [key, value] of Object.entries(access)) {
    if (key === 'action') {
      if (typeof value !== 'string' || !ACTION_RE.test(value)) {
        throw new Error(`Invalid access.action "${String(value)}" for "${data.plural}" (expected '<package>:<verb>', e.g. 'bookings:manage')`)
      }
      continue
    }
    if (!ACCESS_VALUES[key]) {
      throw new Error(`Invalid access key "${key}" for "${data.plural}" (allowed: ${[...Object.keys(ACCESS_VALUES), 'action'].join(', ')})`)
    }
    if (!ACCESS_VALUES[key].includes(value as string)) {
      throw new Error(`Invalid access.${key} "${String(value)}" for "${data.plural}" (allowed: ${ACCESS_VALUES[key].join(' | ')})`)
    }
  }
  return access as CollectionAccess
}

/** The action this collection's guards ask `can()` for (#4108) — never a role name. */
export function accessAction(data: Record<string, any>): string {
  return resolveAccess(data).action ?? DEFAULT_ACCESS_ACTION
}

const CAN_IMPORT = `import { can } from '@fyit/crouton-auth/server/utils/team-auth'`

// Import + call for the auth step. A guarded handler ('admin') uses requireCan
// with the collection's action (it resolves the team and checks membership
// itself); otherwise unchanged.
function authImport(admin: boolean): string {
  return admin
    ? `import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'`
    : `import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'`
}
function authCall(admin: boolean, destructure: string, action: string): string {
  return admin
    ? `const { ${destructure} } = await requireCan(event, '${action}')`
    : `const { ${destructure} } = await resolveTeamAndCheckMembership(event)`
}

function bodyFieldsSchemaOf(data: Record<string, any>): string {
  return data.serverFieldsSchema ?? data.fieldsSchema
}

export function generateGetEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { pascalCase, pascalCasePlural, layerPascalCase, plural, singular, layer } = data
  const prefixedPascalCase = `${layerPascalCase}${pascalCase}`
  const prefixedPascalCasePlural = `${layerPascalCase}${pascalCasePlural}`

  // Check if this collection has translations
  const hasTranslations = config?.translations?.collections?.[plural] || config?.translations?.collections?.[singular]

  // Reference fields that can scope the list (e.g. ?eventId=…, ?assigneeId=…, ?owner=…).
  // Shared with database-queries.ts so these params and the getAll* opts cannot drift.
  const filterFields = collectFilterFields(data, config)
  const fkInner = filterFields.map((f: string) => `${f}: query.${f} ? String(query.${f}) : undefined`).join(', ')
  const nonPagCall = filterFields.length
    ? `getAll${prefixedPascalCasePlural}(team.id, { ${fkInner} })`
    : `getAll${prefixedPascalCasePlural}(team.id)`
  const pagArgInner = filterFields.length
    ? `${fkInner}, limit: pageSize, offset: (page - 1) * pageSize`
    : `limit: pageSize, offset: (page - 1) * pageSize`
  const pagCall = `getAll${prefixedPascalCasePlural}(team.id, { ${pagArgInner} })`

  const queriesPath = '../../../../database/queries'

  // list: 'own' — non-admins only ever read rows they own, on every read path
  const own = resolveAccess(data).list === 'own'
  const ownerArg = own ? ', ownerId' : ''
  const nonPagCallOwn = own
    ? (filterFields.length ? nonPagCall.replace(/ \}\)$/, ', ownerId })') : `getAll${prefixedPascalCasePlural}(team.id, { ownerId })`)
    : nonPagCall
  const pagCallOwn = own ? pagCall.replace(/ \}\)$/, ', ownerId })') : pagCall
  const ownerSetup = own
    ? `
  // list: 'own' — members with '${accessAction(data)}' see the whole team, others only their own rows
  const ownerId = (await can(team.id, user.id, '${accessAction(data)}', event)) ? undefined : user.id
`
    : ''

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { getAll${prefixedPascalCasePlural}, get${prefixedPascalCasePlural}ByIds } from '${queriesPath}'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'${own ? `\n${CAN_IMPORT}` : ''}

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { ${own ? 'team, user' : 'team'} } = await resolveTeamAndCheckMembership(event)
  authTimer.end()
${ownerSetup}
  const query = getQuery(event)${hasTranslations
    ? ``
    : ''}

  const dbTimer = timing.start('db')
  if (query.ids) {
    const ids = String(query.ids).split(',')
    const result = await get${prefixedPascalCasePlural}ByIds(team.id, ids${ownerArg})
    dbTimer.end()
    return result
  }

  // Opt-in pagination: ?page=1&pageSize=10 → { items, total, page, pageSize }
  if (query.page !== undefined) {
    const page = Math.max(1, Number(query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 10))
    const { items, total } = await ${pagCallOwn}
    dbTimer.end()
    return { items, total, page, pageSize }
  }

  const result = await ${nonPagCallOwn}
  dbTimer.end()
  return result
})`)
}

/**
 * Import names + call lines for the write-time reference checks (#3378 same-team records,
 * #1958 person fields must be team members). `lead`/`trail` wrap each call so POST and PATCH
 * keep their own spacing. Split out to keep the endpoint generators small.
 */
function buildReferenceAsserts(data: Record<string, any>, prefixedPascalCase: string, lead: string, trail: string) {
  const checks: Array<{ name: string, comment: string, args: string }> = []
  if (collectTeamRefFields(data).length > 0) {
    checks.push({ name: `assert${prefixedPascalCase}References`, comment: 'Referenced records must belong to this team (#3378)', args: 'team.id, body' })
  }
  if (collectPersonRefFields(data).length > 0) {
    checks.push({ name: `assert${prefixedPascalCase}TeamMembers`, comment: 'Person fields must be members of this team (#1958)', args: 'event, team.id, body' })
  }
  return {
    assertImport: checks.map(c => `, ${c.name}`).join(''),
    assertCall: checks.map(c => `${lead}  // ${c.comment}\n  await ${c.name}(${c.args})${trail}`).join(''),
  }
}

/**
 * Activité recording (#4766): generated create / update / delete endpoints call the
 * `crouton:activity` hook after a successful save. The key is both the schema table export
 * (`database-schema.ts`) and the browser registry key (`compose-layout.ts` registryKeyFor),
 * so server and browser entries name the same list. Mirrors the hand-written step 1 pattern.
 */
function activityKey(data: Record<string, any>): string {
  return `${data.layerCamelCase}${data.pascalCasePlural}`
}

// The before-row read's imports (PATCH/DELETE). The hook itself is `useServerHooks` from
// `nuxt/server`, added by withServerImports (#5578).
function activityImports(data: Record<string, any>): string {
  return [
    `import { eq, and } from 'drizzle-orm'`,
    `import { ${activityKey(data)} } from '../../../../database/schema'`,
  ].join('\n')
}

// The plain row before the save — never get…ByIds (it adds joined people and rewrites empty JSON)
function activityBeforeRead(key: string, idVar: string): string {
  return `  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(${key})
      .where(and(eq(${key}.id, ${idVar}), eq(${key}.teamId, team.id)))
  }
  catch { before = null }

`
}

function activityBlock(data: Record<string, any>, operation: 'create' | 'update' | 'delete', fields: string): string {
  const apiPath = `${data.layer}-${data.plural}`
  return `
  // One Activité \`${operation}\` entry; a hook failure never fails the save (#4766)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: '${operation}', collection: '${activityKey(data)}',
      ${fields},
    })
  }
  catch (err) { console.error('[${apiPath}] Activity hook failed:', err) }`
}

// Opted-in translatable slug → the queries import and the call that fills and de-duplicates it
// before a save (#5356). Not opted in → both empty, so the handler generates exactly as before.
function slugPrepareParts(data: Record<string, any>, config: Record<string, any> | null, mode: 'post' | 'patch'): { slugImport: string, slugCall: string } {
  const { fields, plural, camelCase } = data
  if (!resolveSlugOptIn({ fields, config, plural, collection: plural })) return { slugImport: '', slugCall: '' }
  const fn = `prepare${data.layerPascalCase}${data.pascalCasePlural}Slugs`
  const slugCall = mode === 'post'
    ? `\n  // Fill and de-duplicate readable-address slugs (#5356)\n  await ${fn}(team.id, dataWithoutId)`
    : `\n\n  // Fill and de-duplicate readable-address slugs; the row's own slug never counts as taken (#5356)\n  if (body.translations !== undefined || body.slug !== undefined) {\n    await ${fn}(team.id, body, ${camelCase}Id)\n  }`
  return { slugImport: `, ${fn}`, slugCall }
}

export function generatePostEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { singular, pascalCase, pascalCasePlural, layerPascalCase, layer, plural, fields } = data
  const prefixedPascalCase = `${layerPascalCase}${pascalCase}`
  const prefixedPascalCasePlural = `${layerPascalCase}${pascalCasePlural}`

  const queriesPath = '../../../../database/queries'

  // Check if hierarchy is enabled
  const hasHierarchy = data.hierarchy?.enabled === true

  const adminCreate = resolveAccess(data).create === 'admin'

  // Get hierarchy field names
  const parentField = data.hierarchy?.parentField || 'parentId'
  const pathField = data.hierarchy?.pathField || 'path'
  const depthField = data.hierarchy?.depthField || 'depth'

  // Check if schema has a userId field (uploader tracking — auto-populated from auth)
  const hasUserIdField = fields.some(f => f.name === 'userId')

  // Check if there are any date fields
  const dateFields = fields.filter(f => f.type === 'date')
  const hasDateFields = dateFields.length > 0

  // Generate date conversion code if needed
  const dateConversions = hasDateFields
    ? dateFields.map(field =>
      `  // Convert date string to Date object
  if (dataWithoutId.${field.name}) {
    dataWithoutId.${field.name} = new Date(dataWithoutId.${field.name})
  }`
    ).join('\n') + '\n'
    : ''

  // Generate imports based on hierarchy needs
  const { assertImport, assertCall } = buildReferenceAsserts(data, prefixedPascalCase, '\n', '\n')
  const { slugImport, slugCall } = slugPrepareParts(data, config, 'post')
  const imports = hasHierarchy
    ? `import { create${prefixedPascalCase}, get${prefixedPascalCasePlural}ByIds${assertImport}${slugImport} } from '${queriesPath}'
import { nanoid } from 'nanoid'`
    : `import { create${prefixedPascalCase}${assertImport}${slugImport} } from '${queriesPath}'`

  // Generate hierarchy path calculation code if needed
  const hierarchyCalc = hasHierarchy
    ? `
  // Generate ID upfront for correct path calculation
  const recordId = nanoid()

  // Calculate path based on parentId
  let ${pathField} = \`/\${recordId}/\`
  let ${depthField} = 0

  if (dataWithoutId.${parentField}) {
    const [parent] = await get${prefixedPascalCasePlural}ByIds(team.id, [dataWithoutId.${parentField}])
    if (parent) {
      ${pathField} = \`\${parent.${pathField}}\${recordId}/\`
      ${depthField} = (parent.${depthField} || 0) + 1
    }
  }
`
    : ''

  // Generate metadata fields for create call
  const metadataFields = `\n    createdBy: user.id,\n    updatedBy: user.id`

  // Generate the create call based on hierarchy
  const createCall = hasHierarchy
    ? `const result = await create${prefixedPascalCase}({
    ...dataWithoutId,
    id: recordId,
    ${pathField},
    ${depthField},
    teamId: team.id,${hasUserIdField ? '\n    userId: user.id,' : ''}
    owner: user.id,${metadataFields}
  })`
    : `const result = await create${prefixedPascalCase}({
    ...dataWithoutId,
    teamId: team.id,${hasUserIdField ? '\n    userId: user.id,' : ''}
    owner: user.id,${metadataFields}
  })`

  // Repeater fields reference a named item schema in fieldsSchema; define it
  // locally so the server validation doesn't reference an undefined symbol.
  const itemSchemasPrefix = data.repeaterItemSchemasCode ? `${data.repeaterItemSchemasCode}\n\n` : ''

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
${imports}
${authImport(adminCreate)}
import { z } from 'zod'

${itemSchemasPrefix}const bodySchema = z.object({
  ${bodyFieldsSchemaOf(data)}
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  ${authCall(adminCreate, 'team, user', accessAction(data))}
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
${assertCall}
  // body is the validated payload (id is not part of the schema)${hasHierarchy ? ' — we generate the id for path calculation' : ' — the database generates the id'}
  const dataWithoutId = body${slugCall}
${hierarchyCalc}
${dateConversions}  const dbTimer = timing.start('db')
  ${createCall}
  dbTimer.end()
${activityBlock(data, 'create', 'itemId: result.id, after: result as Record<string, unknown>')}
  return result
})`)
}

export function generatePatchEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { singular, camelCase, pascalCase, pascalCasePlural, layerPascalCase, fields, plural, layer } = data
  const prefixedPascalCase = `${layerPascalCase}${pascalCase}`
  const prefixedPascalCasePlural = `${layerPascalCase}${pascalCasePlural}`

  // Check if this collection has translations
  const hasTranslations = config?.translations?.collections?.[plural] || config?.translations?.collections?.[singular]

  // Add imports based on translation needs
  const queriesPath = '../../../../database/queries'
  const { assertImport, assertCall } = buildReferenceAsserts(data, prefixedPascalCase, '\n\n', '')
  // after the translations merge, so a summary-only edit keeps the row's slugs (#5356)
  const { slugImport, slugCall } = slugPrepareParts(data, config, 'patch')
  const imports = hasTranslations
    ? `import { update${prefixedPascalCase}, get${prefixedPascalCasePlural}ByIds${assertImport}${slugImport} } from '${queriesPath}'`
    : `import { update${prefixedPascalCase}${assertImport}${slugImport} } from '${queriesPath}'`

  // Repeater fields reference a named item schema in fieldsSchema; define it
  // locally so the server validation doesn't reference an undefined symbol.
  const itemSchemasPrefix = data.repeaterItemSchemasCode ? `${data.repeaterItemSchemasCode}\n\n` : ''

  // Post-merge default-locale invariant (#1414): the wire schema allows
  // partial-locale payloads, so "the default locale keeps its required
  // fields" is checked on the merged RESULT, mirroring the POST refine.
  const translatableNames: string[] = Array.isArray(hasTranslations) ? hasTranslations : []
  const requiredTranslatable = fields.filter((f: any) => translatableNames.includes(f.name) && f.meta?.required)
  const defaultLocale = config?.defaultLocale || 'en'
  const mergedInvariant = requiredTranslatable.length > 0
    ? `
    if (!(merged.${defaultLocale} && ${requiredTranslatable.map((f: any) => `merged.${defaultLocale}.${f.name}`).join(' && ')})) {
      throw createError({
        status: 400,
        statusText: 'Translations for ${requiredTranslatable.map((f: any) => f.name).join(', ')} (${defaultLocale}) are required'
      })
    }`
    : ''

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
${imports}
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
${CAN_IMPORT}
${activityImports(data)}
import { z } from 'zod'

${itemSchemasPrefix}const bodySchema = z.object({
  ${data.patchFieldsSchema ?? bodyFieldsSchemaOf(data)}${hasTranslations ? ',\n  // Transient hint: which locale the translation patch targets (not a column)\n  locale: z.string().optional()' : ''}
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { ${camelCase}Id } = getRouterParams(event, { decode: true })
  if (!${camelCase}Id) {
    throw createError({ status: 400, statusText: 'Missing ${singular} ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)${assertCall}${hasTranslations
    ? `

  // Merge translations into the existing record (partial-locale PATCH, #1414):
  // each sent locale patches per-field; a null locale entry deletes that
  // locale; omitted locales and fields stay untouched. The default-locale
  // invariant is enforced on the merged result, not the wire payload.
  if (body.translations) {
    const [existing] = await get${prefixedPascalCasePlural}ByIds(team.id, [${camelCase}Id]) as any[]
    const merged: Record<string, any> = { ...(existing?.translations ?? {}) }
    for (const [loc, patch] of Object.entries(body.translations)) {
      if (patch === null) {
        delete merged[loc]
      } else {
        merged[loc] = { ...merged[loc], ...patch }
      }
    }${mergedInvariant}
    body.translations = merged
  }`
    : ''}${slugCall}

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {${hasTranslations ? `
    if (key === 'locale') continue // transient translation hint, not a column` : ''}
    if (value !== undefined) {
      updates[key] = value
    }
  }

${activityBeforeRead(activityKey(data), `${camelCase}Id`)}  const dbTimer = timing.start('db')
  const result = await update${prefixedPascalCase}(${camelCase}Id, team.id, user.id, updates, { seesAll: await can(team.id, user.id, '${accessAction(data)}', event) })
  dbTimer.end()
${activityBlock(data, 'update', `itemId: ${camelCase}Id, before, after: result as Record<string, unknown>`)}
  return result
})`)
}

export function generateDeleteEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { singular, camelCase, pascalCase, layerPascalCase, layer, plural } = data
  const prefixedPascalCase = `${layerPascalCase}${pascalCase}`

  const queriesPath = '../../../../database/queries'

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { delete${prefixedPascalCase} } from '${queriesPath}'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
${CAN_IMPORT}
${activityImports(data)}

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { ${camelCase}Id } = getRouterParams(event, { decode: true })
  if (!${camelCase}Id) {
    throw createError({ status: 400, statusText: 'Missing ${singular} ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

${activityBeforeRead(activityKey(data), `${camelCase}Id`)}  const dbTimer = timing.start('db')
  const result = await delete${prefixedPascalCase}(${camelCase}Id, team.id, user.id, { seesAll: await can(team.id, user.id, '${accessAction(data)}', event) })
  dbTimer.end()
${activityBlock(data, 'delete', `itemId: ${camelCase}Id, before`)}
  return result
})`)
}

// Generate move endpoint for hierarchy-enabled collections
// Creates [id]/move.patch.ts - moves an item to a new parent and position
export function generateMoveEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { singular, camelCase, pascalCase, layerPascalCase } = data
  const prefixedPascalCase = `${layerPascalCase}${pascalCase}`

  const queriesPath = '../../../../../database/queries'
  const admin = resolveAccess(data).reorder === 'admin'

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updatePosition${prefixedPascalCase} } from '${queriesPath}'
${authImport(admin)}

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { ${camelCase}Id } = getRouterParams(event, { decode: true })
  if (!${camelCase}Id) {
    throw createError({ status: 400, statusText: 'Missing ${singular} ID' })
  }

  const authTimer = timing.start('auth')
  ${authCall(admin, 'team', accessAction(data))}
  authTimer.end()

  const body = await readBody<{ order?: number, parentId?: string | null }>(event)

  // Validate input
  if (typeof body?.order !== 'number') {
    throw createError({ status: 400, statusText: 'order is required and must be a number' })
  }

  // parentId can be null (move to root) or a valid ID
  const parentId = body.parentId ?? null

  const dbTimer = timing.start('db')
  const result = await updatePosition${prefixedPascalCase}(team.id, ${camelCase}Id, parentId, body.order)
  dbTimer.end()
  return result
})`)
}

// Generate reorder endpoint for hierarchy-enabled or sortable collections
// Creates reorder.patch.ts - bulk updates order for siblings within same parent
export function generateReorderEndpoint(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { pascalCase, pascalCasePlural, layerPascalCase } = data
  const prefixedPascalCasePlural = `${layerPascalCase}${pascalCasePlural}`

  const queriesPath = '../../../../database/queries'
  const admin = resolveAccess(data).reorder === 'admin'

  return withServerImports(`// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { reorderSiblings${prefixedPascalCasePlural} } from '${queriesPath}'
${authImport(admin)}

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  ${authCall(admin, 'team', accessAction(data))}
  authTimer.end()

  const body = await readBody<{ updates?: { id: string, order: number }[] }>(event)

  // Validate input - expect array of { id, order }
  if (!Array.isArray(body?.updates)) {
    throw createError({ status: 400, statusText: 'updates must be an array' })
  }

  for (const update of body.updates) {
    if (!update.id || typeof update.order !== 'number') {
      throw createError({
        status: 400,
        statusText: 'Each update must have id and order (number)'
      })
    }
  }

  const dbTimer = timing.start('db')
  const result = await reorderSiblings${prefixedPascalCasePlural}(team.id, body.updates)
  dbTimer.end()
  return result
})`)
}
