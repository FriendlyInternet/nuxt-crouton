<script setup lang="ts">
/**
 * Email Templates Page
 *
 * Customize auth email content per email type.
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`) with Opslaan, greyed
 * until a text really changed (utils/email-templates.ts, #4982).
 *
 * @route /admin/[team]/team/email-templates
 */
import {
  cleanEmailSettings,
  emailTemplatesChanged,
  type EmailTypeKey,
  type OverrideFields,
  type EmailSettings
} from '../../../../utils/email-templates'

definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { teamId } = useTeamContext()
const { t } = useT()
const canManage = useCan('team:manage')
const notify = useNotify()

// Same label the side menu shows for this page ("E-mailsjablonen")
const emailTemplatesPage = TEAM_ADMIN_PAGES.find(p => p.key === 'email-templates') ?? { label: 'emailTemplates.title', fallback: 'Email Templates' }
const title = computed(() => t(emailTemplatesPage.label) || emailTemplatesPage.fallback)

// Email types with metadata
const emailTypes = computed(() => [
  {
    key: 'password-reset' as const,
    label: t('emailTemplates.types.passwordReset.label'),
    icon: 'i-lucide-key-round',
    description: t('emailTemplates.types.passwordReset.description'),
    variables: ['{{name}}', '{{brandName}}', '{{minutes}}'],
    defaults: {
      greeting: 'Hi {{name}}',
      body: 'Someone requested a password reset for your account. Click the link below to choose a new password.',
      buttonText: 'Reset password',
      footer: 'This link expires in {{minutes}} minutes. If you didn\'t request this, you can safely ignore this email.'
    }
  },
  {
    key: 'verification' as const,
    label: t('emailTemplates.types.verification.label'),
    icon: 'i-lucide-mail-check',
    description: t('emailTemplates.types.verification.description'),
    variables: ['{{name}}', '{{brandName}}', '{{minutes}}'],
    defaults: {
      greeting: 'Hi {{name}}',
      body: 'Please verify your email address by clicking the link below.',
      buttonText: 'Verify email',
      footer: 'This link expires in {{minutes}} minutes. If you didn\'t create an account, you can safely ignore this email.'
    }
  },
  {
    key: 'magic-link' as const,
    label: t('emailTemplates.types.magicLink.label'),
    icon: 'i-lucide-wand-sparkles',
    description: t('emailTemplates.types.magicLink.description'),
    variables: ['{{name}}', '{{brandName}}', '{{minutes}}'],
    defaults: {
      greeting: 'Hi {{name}}',
      body: 'Click the link below to sign in to your {{brandName}} account.',
      buttonText: 'Sign in',
      footer: 'This link expires in {{minutes}} minutes. If you didn\'t request this, you can safely ignore this email.'
    }
  },
  {
    key: 'team-invite' as const,
    label: t('emailTemplates.types.teamInvite.label'),
    icon: 'i-lucide-user-plus',
    description: t('emailTemplates.types.teamInvite.description'),
    variables: ['{{inviterName}}', '{{teamName}}', '{{role}}', '{{brandName}}'],
    defaults: {
      body: '{{inviterName}} has invited you to join {{teamName}} on {{brandName}}.',
      buttonText: 'Join {{teamName}}',
      footer: 'If you weren\'t expecting this invitation, you can safely ignore this email.'
    }
  },
  {
    key: 'welcome' as const,
    label: t('emailTemplates.types.welcome.label'),
    icon: 'i-lucide-party-popper',
    description: t('emailTemplates.types.welcome.description'),
    variables: ['{{name}}', '{{brandName}}'],
    defaults: {
      greeting: 'Welcome aboard, {{name}}',
      body: 'Your account is ready. Here\'s how to get started:',
      buttonText: 'Get Started',
      footer: 'Questions? Just reply to this email — we\'re here to help.'
    }
  }
])

const isLoading = ref(true)
const isSaving = ref(false)
const activeType = ref<EmailTypeKey>('password-reset')
const settings = ref<EmailSettings>({})
// Last loaded/saved copy — starts as {} because loadSettings can return before taking one
const snapshot = ref<EmailSettings>({})

function takeSnapshot() {
  snapshot.value = JSON.parse(JSON.stringify(settings.value)) as EmailSettings
}

const hasChanges = computed(() => emailTemplatesChanged(settings.value, snapshot.value))
const canSave = computed(() => hasChanges.value && canManage.value && !isLoading.value && !isSaving.value)

const actions = computed(() => {
  if (!canManage.value) return []
  return [{
    label: t('common.save'),
    icon: 'i-lucide-check',
    color: 'primary' as const,
    loading: isSaving.value,
    disabled: !canSave.value,
    onClick: () => { save() }
  }]
})

// Current type metadata
const currentType = computed(() => emailTypes.value.find(t => t.key === activeType.value)!)

// Current form values (reactive proxy into settings)
const form = computed({
  get: () => settings.value[activeType.value] || {},
  set: (val: OverrideFields) => { settings.value[activeType.value] = val }
})

function updateField(field: keyof OverrideFields, value: string) {
  if (!settings.value[activeType.value]) {
    settings.value[activeType.value] = {}
  }
  settings.value[activeType.value]![field] = value || undefined
}

function getFieldValue(field: keyof OverrideFields): string {
  return form.value[field] || ''
}

function getPlaceholder(field: keyof OverrideFields): string {
  return currentType.value.defaults[field as keyof typeof currentType.value.defaults] || ''
}

// Whether current type has any overrides
function hasOverrides(key: EmailTypeKey): boolean {
  const overrides = settings.value[key]
  if (!overrides) return false
  return Object.values(overrides).some(v => v && v.trim())
}

async function loadSettings() {
  if (!teamId.value) return
  isLoading.value = true
  try {
    const data = await $fetch<EmailSettings>(`/api/teams/${teamId.value}/settings/email`)
    settings.value = data || {}
  } catch {
    // Settings may not exist yet
  } finally {
    takeSnapshot()
    isLoading.value = false
  }
}

async function save() {
  if (!teamId.value) return
  isSaving.value = true
  try {
    // Clean empty strings before saving
    const cleaned = cleanEmailSettings(settings.value)

    await $fetch(`/api/teams/${teamId.value}/settings/email`, {
      method: 'PATCH',
      body: cleaned
    })
    settings.value = cleaned
    takeSnapshot()
    notify.success(t('common.saved'), { description: t('emailTemplates.settingsSaved') })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : t('emailTemplates.failedToSave')
    notify.error(t('common.error'), { description: message })
  } finally {
    isSaving.value = false
  }
}

// Leaving with unsaved templates asks first (#5244)
useLeaveGuard({ hasChanges, save, label: title })

function resetType() {
  delete settings.value[activeType.value]
  settings.value = { ...settings.value }
}

onMounted(loadSettings)
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :actions="actions"
    />

    <!-- Body: access restricted → loading spinner → content -->
    <div class="p-4 sm:p-6 max-w-5xl">
      <TeamAccessRestricted v-if="!canManage" />

      <div v-else-if="isLoading" class="flex items-center justify-center py-8">
        <UIcon name="i-lucide-loader-2" class="size-6 animate-spin text-muted" />
      </div>

      <div v-else class="space-y-6">
        <p class="text-sm text-muted">
          {{ $t('emailTemplates.description') }}
        </p>

        <div class="flex flex-col lg:flex-row gap-6">
          <!-- Email type selector (sidebar) -->
          <div class="lg:w-56 shrink-0">
            <!-- Type nav — UButton (not raw buttons) so themes reach it (#1410) -->
            <nav class="flex lg:flex-col gap-1">
              <UButton
                v-for="type in emailTypes"
                :key="type.key"
                :color="activeType === type.key ? 'primary' : 'neutral'"
                :variant="activeType === type.key ? 'soft' : 'ghost'"
                size="md"
                class="w-full justify-start gap-2 text-left"
                :class="activeType === type.key ? '' : 'text-muted hover:text-default'"
                @click="activeType = type.key"
              >
                <UIcon :name="type.icon" class="size-4 shrink-0" />
                <span class="truncate">{{ type.label }}</span>
                <span
                  v-if="hasOverrides(type.key)"
                  class="size-1.5 rounded-full bg-primary ml-auto shrink-0"
                />
              </UButton>
            </nav>
          </div>

          <!-- Edit form -->
          <div class="flex-1 space-y-5">
            <!-- Type description -->
            <div class="flex items-start gap-3 p-3 rounded-lg bg-elevated">
              <UIcon :name="currentType.icon" class="size-5 text-muted mt-0.5 shrink-0" />
              <div>
                <p class="text-sm font-medium">{{ currentType.label }}</p>
                <p class="text-xs text-muted mt-0.5">{{ currentType.description }}</p>
              </div>
            </div>

            <!-- Available variables -->
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs text-muted">{{ $t('emailTemplates.variables') }}:</span>
              <code
                v-for="v in currentType.variables"
                :key="v"
                class="text-xs px-1.5 py-0.5 rounded bg-elevated text-default font-mono"
              >{{ v }}</code>
            </div>

            <!-- Fields -->
            <div class="space-y-4">
              <UFormField :label="$t('emailTemplates.fields.subject')">
                <UInput
                  :model-value="getFieldValue('subject')"
                  :placeholder="$t('emailTemplates.leaveEmptyForDefault')"
                  class="w-full"
                  @update:model-value="updateField('subject', $event as string)"
                />
              </UFormField>

              <UFormField
                v-if="'greeting' in currentType.defaults"
                :label="$t('emailTemplates.fields.greeting')"
              >
                <UInput
                  :model-value="getFieldValue('greeting')"
                  :placeholder="getPlaceholder('greeting')"
                  class="w-full"
                  @update:model-value="updateField('greeting', $event as string)"
                />
              </UFormField>

              <UFormField :label="$t('emailTemplates.fields.body')">
                <UTextarea
                  :model-value="getFieldValue('body')"
                  :placeholder="getPlaceholder('body')"
                  :rows="3"
                  class="w-full"
                  @update:model-value="updateField('body', $event as string)"
                />
              </UFormField>

              <UFormField
                v-if="'buttonText' in currentType.defaults"
                :label="$t('emailTemplates.fields.buttonText')"
              >
                <UInput
                  :model-value="getFieldValue('buttonText')"
                  :placeholder="getPlaceholder('buttonText')"
                  class="w-full"
                  @update:model-value="updateField('buttonText', $event as string)"
                />
              </UFormField>

              <UFormField :label="$t('emailTemplates.fields.footer')">
                <UTextarea
                  :model-value="getFieldValue('footer')"
                  :placeholder="getPlaceholder('footer')"
                  class="w-full"
                  :rows="2"
                  @update:model-value="updateField('footer', $event as string)"
                />
              </UFormField>
            </div>

            <!-- Per-e-mail reset (Opslaan lives in the page bar, #4982) -->
            <div
              v-if="hasOverrides(activeType)"
              class="flex items-center pt-2"
            >
              <UButton
                :label="$t('emailTemplates.resetToDefaults')"
                variant="ghost"
                color="neutral"
                size="sm"
                icon="i-lucide-rotate-ccw"
                @click="resetType"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
