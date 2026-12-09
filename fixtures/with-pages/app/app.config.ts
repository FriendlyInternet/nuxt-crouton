import { translationsUiConfig } from '@fyit/crouton-i18n/app/composables/useTranslationsUi'

import {mainItemsConfig} from '../layers/main/collections/items/app/composables/useMainItems';


import {mainArticlesConfig} from '../layers/main/collections/articles/app/composables/useMainArticles';


export default defineAppConfig({
  croutonCollections: {
    translationsUi: translationsUiConfig,
    mainItems: mainItemsConfig,
    mainArticles: mainArticlesConfig
  }
})