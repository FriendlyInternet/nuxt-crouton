import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * #4536 made the unsaved-changes bar on the Look & Feel page readable on a
 * phone; #4612 then moved it out of the page into the user pill's slide-out
 * (`<CroutonPillNotice>`): Save is the pill's action, Undo goes first in the
 * pill menu, and no sticky bar floats over the pill any more.
 *
 * Source-shape test: crouton-admin has no component-mount harness (vitest env
 * `node`), so this reads the component the page actually renders.
 */
const source = readFileSync(
  fileURLToPath(new URL('../app/components/TeamThemeSettings.vue', import.meta.url)),
  'utf8'
)

function saveBarBlock(): string {
  const start = source.indexOf('v-if="hasChanges"')
  expect(start).toBeGreaterThan(-1)
  const open = source.lastIndexOf('<', start)
  const end = source.indexOf('/>', start)
  return source.slice(open, end + 2)
}

describe('TeamThemeSettings unsaved-changes bar', () => {
  // covers: #4612 T7 — the notice lives in the user pill, not in a sticky bar
  it('is a CroutonPillNotice with Save as its action and Undo in the pill menu', () => {
    const bar = saveBarBlock()
    expect(bar.startsWith('<CroutonPillNotice')).toBe(true)
    expect(bar).toContain(":title=\"t('themeSettings.unsavedChanges')\"")
    expect(bar).toContain(':actions="unsavedActions"')
    expect(bar).toContain(':menu-items="unsavedMenuItems"')
    expect(bar).not.toMatch(/\bsticky\b/)
    expect(source).toMatch(/const unsavedActions = computed\(\(\) => \[\s*\{ label: t\('common\.save'\)[^\n]*onClick: handleSave/)
    expect(source).toMatch(/const unsavedMenuItems = computed\(\(\) => \[\s*\{ label: t\('themeSettings\.undo'\)[^\n]*onSelect: revertChanges/)
  })

  // covers: T1
  it('no longer uses the see-through background', () => {
    // (the selected preset card keeps its own bg-primary/5 tint on purpose)
    expect(saveBarBlock()).not.toContain('bg-primary/5')
  })

  // covers: #4612 — the old floating bar is gone from the page
  it('no longer renders the sticky bottom-4 bar', () => {
    expect(source).not.toContain('sticky bottom-4')
  })
})

describe('Editorial theme', () => {
  const editorialCss = readFileSync(
    fileURLToPath(new URL('../../crouton-themes/editorial/assets/css/main.css', import.meta.url)),
    'utf8'
  )

  // covers: T2
  it('has no .sticky.justify-between save-bar patch', () => {
    expect(editorialCss).not.toContain('.sticky.justify-between')
  })
})
