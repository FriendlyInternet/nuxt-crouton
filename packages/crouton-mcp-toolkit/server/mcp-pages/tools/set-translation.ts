import { z } from 'zod'
import { setTranslationTool, TRANSLATION_NO_DELETE_NOTE } from '../lib/translations'
import { translationDeps } from '../lib/translations-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'set_translation',
  description: `Change one of the team's interface texts by key (such as table.search), for one or more of the site's languages, like Admin → Translations. Needs the translations permission (site admin/owner). Only the site's languages; a text the system locks is refused; other languages already set are kept. No delete: ${TRANSLATION_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    keyPath: z.string().describe('the text\'s key, e.g. table.search'),
    values: z.record(z.string(), z.string()).describe('{ <language code>: text }, e.g. { "nl": "Vinden" }'),
    namespace: z.string().optional().default('ui').describe('the key\'s namespace (default ui)')
  },
  async handler({ team, keyPath, values, namespace }) {
    return setTranslationTool(pagesAccess(), { team, keyPath, values, namespace }, translationDeps())
  }
})
