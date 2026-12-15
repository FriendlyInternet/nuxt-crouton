/**
 * P3 (#5060) — the workspace Blocks tab's two strings exist in every shipped locale.
 */
import { describe, it, expect } from 'vitest'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import fr from '../i18n/locales/fr.json'

const expected = {
  en: { tab: 'Blocks', noEditor: 'Click in the page text to add blocks' },
  nl: { tab: 'Blokken', noEditor: 'Klik in de tekst van de pagina om blokken toe te voegen' },
  fr: { tab: 'Blocs', noEditor: 'Cliquez dans le texte de la page pour ajouter des blocs' }
}
const locales = { en, nl, fr } as Record<string, any>

// #5091 (P2) — the layout-blocks heading and line
const layoutExpected = {
  en: { layoutBlocks: 'Layout blocks', addingToLayout: 'Adding to the layout' },
  nl: { layoutBlocks: 'Layoutblokken', addingToLayout: 'Toevoegen aan de layout' },
  fr: { layoutBlocks: 'Blocs de mise en page', addingToLayout: 'Ajout dans la mise en page' }
}

describe('P2 (#5091) pages.workspace.blocksPanel layout keys', () => {
  for (const [locale, strings] of Object.entries(layoutExpected)) {
    it(`${locale} has layoutBlocks and addingToLayout`, () => {
      const panel = locales[locale].pages.workspace.blocksPanel
      expect(panel.layoutBlocks).toBe(strings.layoutBlocks)
      expect(panel.addingToLayout).toBe(strings.addingToLayout)
    })
  }
})

describe('P3 pages.workspace.blocksPanel keys', () => {
  for (const [locale, strings] of Object.entries(expected)) {
    it(`${locale} has tab and noEditor`, () => {
      const panel = locales[locale].pages.workspace.blocksPanel
      expect(panel.tab).toBe(strings.tab)
      expect(panel.noEditor).toBe(strings.noEditor)
    })
  }
})
