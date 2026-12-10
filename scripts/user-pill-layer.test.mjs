/**
 * #5077 — the admin user pill stays on top of every panel, and only the pill sets
 * --crouton-pill-space. Text checks on the real component/layout files (the
 * browser behaviour is e2e/pill-on-top.smoke.spec.ts).
 *   node --test scripts/user-pill-layer.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = f => readFileSync(join(ROOT, f), 'utf8')
const PILL = 'packages/crouton-auth/app/components/Crouton/UserPill.vue'
const PILL_SPACE = 'packages/crouton-auth/app/utils/pillSpace.ts'
// #5086: fill screens add the lvh-dvh gap (Safari's bottom bar) on top of the pill's space
const DOC_SCROLL_CSS = 'packages/crouton-core/app/assets/css/admin-doc-scroll.css'

// covers: T3
test('UserPill: onTop (fixed) gives z-50 + pointer-events-auto and taps stop at the pill', () => {
  const src = read(PILL)
  assert.match(src, /onTop\?: boolean/)
  assert.match(src, /const teleported = computed\(\(\) => props\.onTop && props\.placement === 'fixed'\)/)
  assert.match(src, /'z-50 pointer-events-auto'/)
  // stopPropagation on pointerdown, only while on top
  assert.match(src, /@pointerdown="onRootPointerdown"/)
  assert.match(src, /if \(teleported\.value\) e\.stopPropagation\(\)/)
})

// covers: T3
test('UserPill: both menus open above the editor (z-[60] on ui.content)', () => {
  const src = read(PILL)
  assert.match(src, /:ui="\{ content: 'w-64 z-\[60\]' \}"/)
  assert.match(src, /:ui="\{ content: 'w-72 sm:w-80 z-\[60\]' \}"/)
})

// covers: T3
test('UserPill: steps under its own account sheet and sets the pill space via pillSpaceCss', () => {
  const src = read(PILL)
  assert.match(src, /isOpen: accountPanelOpen \} = useAccountSettingsModal\(\)/)
  assert.match(src, /accountPanelOpen\.value \? 'pointer-events-auto' : 'z-50 pointer-events-auto'/)
  assert.match(src, /pillSpaceCss\(visible\.value \? 'shown' : 'hidden'\)/)
})

// covers: T3
test('admin and super-admin layouts mount the pill on-top in #teleports and no longer set --crouton-pill-space', () => {
  for (const f of ['packages/crouton-core/app/layouts/admin.vue', 'packages/crouton-core/app/layouts/super-admin.vue']) {
    const src = read(f)
    assert.match(src, /<Teleport to="#teleports">\s*<CroutonUserPill placement="fixed" on-top \/>\s*<\/Teleport>/, f)
    assert.doesNotMatch(src, /--crouton-pill-space:/, f)
  }
})

const SKIP = new Set(['node_modules', 'dist', '.nuxt', '.output', '.data', '.wrangler'])
function* walk(dir) {
  let names
  try { names = readdirSync(dir) }
  catch { return }
  for (const name of names) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    let st
    try { st = statSync(p) }
    catch { continue }
    if (st.isDirectory()) yield* walk(p)
    else if (/\.(vue|css|ts)$/.test(name)) yield p
  }
}

// covers: T3
test('no --crouton-pill-space setter under packages/ or apps/ except the pill, pillSpace.ts and admin-doc-scroll.css', () => {
  const setters = []
  let scanned = 0
  for (const top of ['packages', 'apps']) {
    for (const file of walk(join(ROOT, top))) {
      scanned++
      if (/--crouton-pill-space:/.test(readFileSync(file, 'utf8'))) setters.push(relative(ROOT, file))
    }
  }
  assert.ok(scanned > 100, `scanned ${scanned} files — the walk found the tree`)
  assert.deepEqual(setters.filter(f => f !== PILL && f !== PILL_SPACE && f !== DOC_SCROLL_CSS && !f.endsWith('.test.ts')), [])
  assert.ok(setters.includes(PILL_SPACE), 'pillSpace.ts sets the variable')
})
