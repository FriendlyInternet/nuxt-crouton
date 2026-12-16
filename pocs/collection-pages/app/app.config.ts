import { translationsUiConfig } from '@fyit/crouton-i18n/app/composables/useTranslationsUi'

import {mainTopicsConfig} from '../layers/main/collections/topics/app/composables/useMainTopics';

import {mainArticlesConfig} from '../layers/main/collections/articles/app/composables/useMainArticles';

export default defineAppConfig({
  croutonCollections: {
    translationsUi: translationsUiConfig,
    mainTopics: mainTopicsConfig,
    mainArticles: mainArticlesConfig
  }
})