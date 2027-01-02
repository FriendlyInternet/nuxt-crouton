/**
 * #4613 T4 — the rule: everything Claude needs to use the page tools is in the
 * tools' own text, nothing needs the code. Read from the real tool and handler
 * files (`defineMcpTool` / `defineMcpHandler` stubbed as identity), and the
 * drift guard: every block and field the descriptions name exists in
 * crouton-pages' real `blockRegistry`.
 */
import { describe, it, expect, vi } from 'vitest'
import { COMMON_BLOCKS_TEXT, LAYOUT_BREAKPOINT_EXAMPLE } from '../server/mcp-pages/lib/tools'
import { checkLayoutForPlacement } from '@fyit/crouton-layout/app/utils/layout-placement-check'

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.defineMcpTool = (def: unknown) => def
  g.defineMcpHandler = (def: unknown) => def
})
vi.mock('../server/mcp-pages/lib/deps', () => ({ pagesToolDeps: () => ({}), pagesAccess: () => undefined }))
vi.mock('../server/mcp-pages/lib/core-settings-deps', () => ({ coreSettingsDeps: () => ({}) }))
vi.mock('../server/mcp-pages/lib/auth', () => ({ resolveSignInAccess: async () => ({}), signInDeps: async () => ({}) }))

import createPage from '../server/mcp-pages/tools/create-page'
import editPage from '../server/mcp-pages/tools/edit-page'
import setHomePage from '../server/mcp-pages/tools/set-home-page'
import updatePageSettings from '../server/mcp-pages/tools/update-page-settings'
import movePage from '../server/mcp-pages/tools/move-page'
import savePage from '../server/mcp-pages/tools/save-page'
import addLayout from '../server/mcp-pages/tools/add-layout'
import readPage from '../server/mcp-pages/tools/read-page'
import listPages from '../server/mcp-pages/tools/list-pages'
import listTeams from '../server/mcp-pages/tools/list-teams'
import listLayoutBlocks from '../server/mcp-pages/tools/list-layout-blocks'
import pagesHandler from '../server/mcp-pages/index'
import { TEXT_NODE_TYPES } from '../server/mcp-pages/lib/page-catalog'

type Def = { name: string, description: string, inputSchema: Record<string, { description?: string }> }
type RegistryField = { name: string, options?: Array<{ value: string }> }

/** `name` or `name: a|b|c` from the description must be a field (with those options) of the block. */
function expectField(type: string, schema: RegistryField[], field: string) {
  const [name, options] = field.split(':').map(s => s.trim())
  const def = schema.find(f => f.name === name)
  expect(def, `${type}.${name}`).toBeTruthy()
  if (options) expect(def!.options!.map(o => o.value), `${type}.${name}`).toEqual(options.split('|'))
}

function expectBlockFields(type: string, schema: RegistryField[], fields: string) {
  expect(schema.length, type).toBeGreaterThan(0)
  for (const field of fields.split(',')) expectField(type, schema, field.trim())
}

/** The text node types named before the first `…Block {` in the list. */
function namedTextTypes(text: string): string[] {
  return text.slice(0, text.indexOf('imageBlock')).replace('Common blocks:', '')
    .replace(/\{[^}]*\}/g, '').split(/[,/>]/).map(s => s.trim()).filter(Boolean)
}

describe('page tool descriptions (#4613)', () => {
  // covers: T4
  it('create_page and edit_page name imageBlock with its fields and the external-URL note', () => {
    for (const tool of [createPage, editPage] as unknown as Def[]) {
      expect(tool.description, tool.name).toContain('imageBlock {src, alt, caption, width: full|large|medium|small}')
      expect(tool.description, tool.name).toMatch(/external https URL: it is stored as a link, not a copy/)
      expect(tool.description, tool.name).toContain('markdown')
      expect(tool.inputSchema.markdown?.description, tool.name).toMatch(/imageBlock/)
    }
  })

  // covers: T4
  it('create_page says it saves a draft; edit_page / add_layout / read_page say they save nothing themselves and point to save_page', () => {
    expect((createPage as unknown as Def).description).toMatch(/Saves the new page as a DRAFT right away \(no Save needed\)/)
    expect((editPage as unknown as Def).description).toContain('Changes the LIVE editor only. edit_page saves nothing itself; the owner clicks Save, or call save_page if they asked you to save.')
    expect((setHomePage as unknown as Def).description).toMatch(/Never publishes/)
    for (const tool of [editPage, addLayout, readPage, listPages, listTeams, listLayoutBlocks] as unknown as Def[]) {
      expect(tool.description, tool.name).toContain('or call save_page if they asked you to save')
      expect(tool.description, tool.name).not.toContain('Nothing is saved until')
    }
  })

  // covers: #5108 T5
  it('save_page says it saves content only, never publishes, and only when asked; the instructions name it', () => {
    const save = (savePage as unknown as Def).description
    expect(save).toBe('Saves the page\'s live text (what the open editor shows) into the saved page, for the given languages or all languages with live text. Only content; never publishes. Call it only when the person asked to save.')
    expect(save).toContain('Only content; never publishes')
    expect(save).toContain('only when the person asked to save')
    const { instructions } = pagesHandler as unknown as { instructions: string }
    expect(instructions).toContain('edit_page and add_layout change the LIVE document of a page — what the open editor shows. They never save by themselves: the owner reviews and clicks Save (Enregistrer). If the person asked you to save, call save_page, then tell them to reload an open editor before saving there.')
    expect(instructions).not.toContain('They never save:')
  })

  // covers: T4 (#4194)
  it('create_page points to update_page_settings / move_page; both new tools say they never publish and to reload an open editor', () => {
    const create = (createPage as unknown as Def).description
    expect(create).toContain('update_page_settings')
    expect(create).toContain('move_page')
    expect(create).not.toMatch(/can't be changed later/)
    for (const tool of [updatePageSettings, movePage] as unknown as Def[]) {
      expect(tool.description, tool.name).toMatch(/Never publishes/)
      expect(tool.description, tool.name).toMatch(/reload/i)
      expect(tool.description, tool.name).toMatch(/Pages editor/)
    }
    const { instructions } = pagesHandler as unknown as { instructions: string }
    expect(instructions).toContain('update_page_settings')
    expect(instructions).toContain('move_page')
  })

  // covers: T4
  it('the connection instructions carry the live-vs-saved line and set_home_page', () => {
    const { instructions } = pagesHandler as unknown as { instructions: string }
    expect(instructions).toContain('create_page saves a draft at once; edit_page / add_layout change only the open editor, so after editing tell the owner to click Save (Enregistrer), unless they asked you to save: then call save_page.')
    expect(instructions).toContain('set_home_page')
    expect(instructions).toMatch(/markdown/)
  })

  // covers: #4743 T4
  it('the connection instructions say the owner can throw away unsaved edits, so Claude re-reads the page', () => {
    const { instructions } = pagesHandler as unknown as { instructions: string }
    expect(instructions).toContain('The owner can throw away unsaved edits in the editor ("Reset to last save"): the page then goes back to its last saved version, so read_page again before editing further.')
  })

  // covers: T4
  it('every block and field named in COMMON_BLOCKS_TEXT exists in crouton-pages\' block registry (or is an editor text node)', async () => {
    const { blockRegistry } = await import('../../crouton-pages/app/utils/block-registry') as { blockRegistry: Record<string, { schema?: RegistryField[] }> }
    const named = [...COMMON_BLOCKS_TEXT.matchAll(/(\w+Block) \{([^}]*)\}/g)]
    expect(named.map(m => m[1])).toEqual(['imageBlock', 'videoBlock', 'embedBlock'])
    for (const [, type, fields] of named) expectBlockFields(type!, blockRegistry[type!]?.schema ?? [], fields!)
    const textTypes = namedTextTypes(COMMON_BLOCKS_TEXT)
    expect(textTypes).toEqual(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'paragraph', 'blockquote', 'codeBlock', 'horizontalRule'])
    // listItem is the list's child node, not a top-level block
    expect(textTypes.filter(type => type !== 'listItem' && !TEXT_NODE_TYPES.includes(type))).toEqual([])
  })
})

describe('paneBlock layouts through edit_page / create_page (#5617)', () => {
  // covers: #5617 T7
  it('only edit_page and create_page take blocks (each is layout-checked)', () => {
    const { tools } = pagesHandler as unknown as { tools: Def[] }
    const takesBlocks = tools.filter(t => t.inputSchema && 'blocks' in t.inputSchema).map(t => t.name)
    expect(takesBlocks, 'a new tool takes blocks: add it to T1 and T2 in mcpPagesLayoutCheck.test.ts first').toEqual(['edit_page', 'create_page'])
  })

  // covers: #5617 T8
  it('the tools\' text says how to change a layout already on the page and that create_page checks it', () => {
    const { instructions } = pagesHandler as unknown as { instructions: string }
    const edit = editPage as unknown as Def
    const create = createPage as unknown as Def
    expect(edit.description).toMatch(/read_page, then .*replace/)
    expect(instructions).toMatch(/read_page, then .*replace/)
    expect(create.description).toContain('paneBlock')
    expect(create.description).toContain('checked like add_layout')
  })
})

describe('the layout texts follow the page (#5821)', () => {
  // covers: #5821 T6
  it('the instructions, add_layout and edit_page name buttons and exactBreakpoints, carry the example and never say "viable" or "768 / 375"', () => {
    const { instructions } = pagesHandler as unknown as { instructions: string }
    const texts: Array<[string, string]> = [
      ['instructions', instructions],
      ['add_layout', (addLayout as unknown as Def).description],
      ['edit_page', (editPage as unknown as Def).description]
    ]
    for (const [name, text] of texts) {
      expect(text, name).toContain('`buttons`')
      expect(text, name).toContain('exactBreakpoints: true')
      expect(text, name).toContain('`warnings`')
      expect(text, name).toContain('`notes`')
      expect(text, name).toContain(LAYOUT_BREAKPOINT_EXAMPLE)
      expect(text, name).not.toMatch(/viable/i)
      expect(text, name).not.toContain('768 / 375')
      // `collapsed` is on its way out (step 10d): not advertised.
      expect(text, name).not.toContain('collapsed')
    }
    expect((createPage as unknown as Def).description).toContain('Returns { pageId }, plus `warnings` and `notes` when a layout block has any.')
  })

  // covers: #5821 T6
  it('the example passes the real check with the real crouton-bookings blocks and no warnings', async () => {
    // app.config calls the Nuxt auto-import `defineAppConfig` (identity at runtime).
    ;(globalThis as Record<string, unknown>).defineAppConfig = (c: unknown) => c
    const registry = (await import('../../crouton-bookings/app/app.config')).default.croutonLayoutBlocks
    const res = checkLayoutForPlacement(JSON.parse(LAYOUT_BREAKPOINT_EXAMPLE), registry)
    expect(res).toMatchObject({ ok: true, errors: [], warnings: [] })
    // The chart is a button below 480, so nothing goes below each other.
    expect(res.notes).toEqual([])
  })
})

describe('stacking the change caused is something to fix (#6149 T3)', () => {
  it('"nothing to fix" holds only for a new layout; edit_page warns for blocks the change pushes below each other', () => {
    const { instructions } = pagesHandler as unknown as { instructions: string }
    const add = (addLayout as unknown as Def).description
    const edit = (editPage as unknown as Def).description
    expect(add).toContain('for a new layout the page does that by itself — tell the owner, nothing to fix')
    expect(instructions).toContain('which the page does by itself for a new layout: tell the owner, there is nothing to fix')
    for (const text of [add, instructions]) {
      expect(text.match(/nothing to fix/g)).toHaveLength(1)
    }
    expect(edit).toContain('`warnings` (parts the page ignores, or blocks your change pushes below each other)')
    expect(edit).toMatch(/keep their row as it was and put the new block in its own row/)
    expect(edit).toContain('Making the new block a button does not help')
    expect(instructions).toContain('blocks your change pushes below each other that sat side by side before')
    for (const [name, text] of [['instructions', instructions], ['add_layout', add], ['edit_page', edit]] as const) {
      expect(text, name).not.toMatch(/\d+px/)
      expect(text, name).not.toMatch(/viable/i)
      expect(text, name).not.toContain('768 / 375')
      expect(text, name).not.toContain('collapsed')
    }
  })
})
