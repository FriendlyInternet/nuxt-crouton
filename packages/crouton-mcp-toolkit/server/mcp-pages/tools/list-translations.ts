import { z } from 'zod'
import { listTranslationsTool, TRANSLATION_NO_DELETE_NOTE } from '../lib/translations'
import { translationDeps } from '../lib/translations-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'list_translations',
  description: `List a team's interface texts (by key, such as table.search) with their default and site values, like Admin → Translations. Needs the translations permission (site admin/owner). Defaults that only live in the app's language files are not listed. At most 100 rows plus a count. No delete: ${TRANSLATION_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    search: z.string().optional().describe('text to find in the key or any of its texts (case-insensitive)'),
    category: z.string().optional().describe('only this category (the first part of the key, e.g. table)'),
    locale: z.string().optional().describe('only rows with a text in this language code')
  },
  async handler({ team, search, category, locale }) {
    return listTranslationsTool(pagesAccess(), { team, search, category, locale }, translationDeps())
  }
})
