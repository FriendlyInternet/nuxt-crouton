<script setup lang="ts">
import { localizeError, isRequestTimeoutError } from '../../utils/errors'
import { isValidEmail } from '../../utils/security'
/**
 * AuthRouteModal
 *
 * Shows auth forms (login / register / forgot-password) in a UModal overlay
 * when navigating to /auth/* from within the app. The router plugin intercepts
 * these navigations and opens this modal instead of performing a page transition.
 *
 * Fresh page loads still use the full auth layout — this only activates for
 * in-app navigations.
 */
import type { FormSubmitEvent, AuthFormField, ButtonProps } from '@nuxt/ui'

const { t } = useT()
const notify = useNotify()
const authModal = useAuthModal()
const { state } = authModal

// Hide the "Go home" escape hatch for apps with no public landing page
// (where '/' just bounces signed-out users back here). Default: shown.
// Also hidden when the modal is dismissable — then the X / Esc / outside-click
// already returns you to the page behind (its own gate), so a "Go home" that
// jumps away would be the wrong, confusing exit.
const authConfig = useAuthConfig()
const showGoHome = computed(() => !state.value.dismissible && authConfig?.ui?.showGoHome !== false)

// Invite-only apps (#3340): hide the "Create account" links, and show a notice
// instead of the register form — unless the visitor came from an invitation
// (accept-invitation sends /auth/register?email=<invited>, so prefillEmail is set).
// The server refuses uninvited sign-ups regardless; this is just the UI half.
const inviteOnly = authConfig?.signup === 'invite'
const inviteOnlyAppName = computed(() => authConfig?.appName || t('auth.inviteOnly.thisApp'))

// Bind UModal open state — setter restores URL when user dismisses
const isOpen = computed({
  get: () => state.value.open,
  set: (val: boolean) => {
    if (!val) authModal.close()
  }
})

// Explicit exit: user chooses to leave the protected route entirely.
// For a hard auth requirement the modal is non-dismissable (outside-click /
// Esc / X disabled) — the page behind requires auth, so the only way out is to
// succeed or to deliberately navigate away. When opened as a dismissable
// "staff door" the X / Esc / outside-click are enabled and restore the page
// behind (see `dismissible` in useAuthModal).
// "Home" is the home page of the public site behind the window (same
// language), or '/' when the window opened over an app page (#4623).
const router = useRouter()
async function handleGoHome() {
  const behind = state.value.previousPath
  const target = behind ? siteHomePath(router.resolve(behind)) : '/'
  state.value.open = false
  await navigateTo(target)
}

// Auth capabilities
const {
  login,
  register,
  loginWithOAuth,
  loginWithMagicLink,
  hasPassword,
  hasOAuth,
  hasMagicLink,
  oauthProviders
} = useAuth()
const { forgotPassword } = usePasswordReset()
const { hasPasskeys, loginWithPasskey, isWebAuthnSupported } = usePasskeys()

// ── Shared state ──────────────────────────────────────────────────────────────

const formError = ref<string | null>(null)
const submitting = ref(false)

// Reset per-form state whenever mode changes
watch(() => state.value.mode, () => {
  formError.value = null
  submitting.value = false
  showMagicLink.value = false
  magicLinkSent.value = false
  magicLinkEmail.value = ''
  emailSent.value = false
  sentEmail.value = ''
  verificationSent.value = false
  verificationEmail.value = ''
})

// Screen reader title mapped from current mode
const modalTitle = computed(() => {
  switch (state.value.mode) {
    case 'register': return t('auth.createYourAccount')
    case 'forgot-password': return t('auth.resetYourPassword')
    default: return t('auth.welcomeBack')
  }
})

// Close modal, restore URL, load the team list, then navigate.
//
// This is the ONLY thing that moves the user after a successful sign-in, so it
// has to be deterministic (#1703). Two things used to make it not be:
//
//  1. `refreshTeams()` was fire-and-forget, so we navigated with an empty team
//     list and left the destination page to race the fetch. Now awaited — the
//     landing route middleware can resolve a team synchronously.
//  2. `navigateTo(redirectTo)` was a silent no-op whenever `redirectTo` matched
//     the router's current route, which is EVERY plain login: the router plugin
//     cancels the navigation to /auth/login and only pushState's the URL, so
//     vue-router still thinks it is at '/'. `force: true` bypasses that
//     same-route dedupe so the guard chain actually re-runs.
async function handleSuccess() {
  const redirectTo = state.value.redirectTo
  state.value.open = false
  // The router plugin used pushState to show /auth/* without navigating,
  // so Vue Router's current route never changed. Restore the URL manually
  // since navigateTo is a no-op when the router already thinks we're there.
  if (import.meta.client) {
    window.history.replaceState(null, '', redirectTo)
  }
  // Populate the team list before navigating — a failure here must not strand
  // the user on the modal, the destination can still recover.
  await useTeam().refreshTeams().catch(() => {})

  // `force` lives on the route LOCATION (vue-router's RouteLocationOptions),
  // not on navigateTo's options. Resolve first so a redirectTo carrying a query
  // or hash survives the round-trip.
  const target = useRouter().resolve(redirectTo)
  await navigateTo(
    { path: target.path, query: target.query, hash: target.hash, force: true },
    { replace: true }
  )
}

// ── OAuth / passkey providers (shared across login & register) ────────────────

const providerConfig: Record<string, { icon: string, name: string }> = {
  github: { icon: 'i-lucide-github', name: 'GitHub' },
  google: { icon: 'i-simple-icons-google', name: 'Google' },
  discord: { icon: 'i-simple-icons-discord', name: 'Discord' },
  twitter: { icon: 'i-lucide-twitter', name: 'X' },
  facebook: { icon: 'i-lucide-facebook', name: 'Facebook' },
  apple: { icon: 'i-simple-icons-apple', name: 'Apple' },
  microsoft: { icon: 'i-simple-icons-microsoft', name: 'Microsoft' },
  linkedin: { icon: 'i-lucide-linkedin', name: 'LinkedIn' }
}

const passkeyAvailable = computed(() => hasPasskeys.value && isWebAuthnSupported())

const oauthButtons = computed<ButtonProps[]>(() => {
  const result: ButtonProps[] = []
  if (hasOAuth.value && oauthProviders.value.length > 0) {
    for (const provider of oauthProviders.value) {
      const cfg = providerConfig[provider] || { icon: 'i-lucide-user', name: provider }
      result.push({ label: t('auth.continueWith', { provider: cfg.name }), icon: cfg.icon, onClick: () => handleOAuth(provider) })
    }
  }
  if (passkeyAvailable.value) {
    result.push({ label: t('auth.signInWithPasskey'), icon: 'i-lucide-fingerprint', onClick: handlePasskey })
  }
  return result
})

async function handleOAuth(provider: string) {
  formError.value = null
  try {
    await loginWithOAuth(provider, state.value.redirectTo)
  } catch (e: unknown) {
    const message = e instanceof Error ? localizeError(e, t) : t('auth.oauthLoginFailed')
    formError.value = message
    notify.error(t('common.error'), { description: message })
  }
}

async function handlePasskey() {
  formError.value = null
  try {
    await loginWithPasskey()
    await handleSuccess()
  } catch (e: unknown) {
    const message = e instanceof Error ? localizeError(e, t) : t('auth.passkeyLoginFailed')
    formError.value = message
    notify.error(t('common.error'), { description: message })
  }
}

// ── Login ─────────────────────────────────────────────────────────────────────

const magicLinkToggled = ref(false)
// Link-only apps (password off, magic link on) open straight in link mode
const showMagicLink = computed({
  get: () => isMagicLinkMode({ hasPassword: hasPassword.value, hasMagicLink: hasMagicLink.value, toggled: magicLinkToggled.value }),
  set: (v: boolean) => { magicLinkToggled.value = v }
})
const magicLinkSent = ref(false)
const magicLinkEmail = ref('')

const loginFields = computed<AuthFormField[]>(() => {
  if (showMagicLink.value) {
    return [{ name: 'email', type: 'email', label: t('auth.email'), placeholder: 'you@example.com', required: true }]
  }
  return [
    { name: 'email', type: 'email', label: t('auth.email'), placeholder: 'you@example.com', required: true },
    { name: 'password', type: 'password', label: t('auth.password'), placeholder: t('auth.placeholders.password'), required: true },
    { name: 'rememberMe', type: 'checkbox', label: t('auth.rememberMe') }
  ]
})

const loginSubmitButton = computed(() => ({
  label: showMagicLink.value ? t('auth.sendMagicLink') : t('auth.signIn'),
  loading: submitting.value,
  block: true
}))

// Prefill credentials from a shared link (e.g. /auth/login?email=…&password=…).
// Fills the fields only — the user still clicks Sign in (we never auto-submit).
//
// This watches the form ref AND the prefill values, `immediate` + `flush: 'post'`
// (#1153): UAuthForm builds its own `state`, so the values can only be written
// once that object exists. The old one-shot `watch(loginFormRef)` fired exactly
// once — before `form.state` was ready it early-returned forever, and a prefill
// arriving after mount (in-app nav → the router plugin opens the modal on an
// already-mounted form) was never applied. Watching both sources means whichever
// lands last still fills the form.
const loginFormRef = useTemplateRef('loginForm')
watch(
  [loginFormRef, () => state.value.prefillEmail, () => state.value.prefillPassword],
  ([form, email, password]) => {
    if (!form?.state) return
    applyLoginPrefill(form.state, { email, password })
  },
  { immediate: true, flush: 'post' }
)

async function onLoginSubmit(event: FormSubmitEvent<{ email: string, password?: string, rememberMe?: boolean }>) {
  formError.value = null
  submitting.value = true

  if (showMagicLink.value) {
    await handleMagicLink(event.data.email)
    submitting.value = false
    return
  }

  // The login UAuthForm carries no `:schema`, so `required` on the fields is
  // cosmetic — an empty submit would reach the server and surface the raw Zod
  // error (`[body.email] Invalid input: expected string, received undefined`).
  // Answer it here instead (#1153).
  if (!event.data.email || !event.data.password) {
    submitting.value = false
    formError.value = t('auth.credentialsRequired')
    return
  }

  try {
    await login({ email: event.data.email, password: event.data.password!, rememberMe: event.data.rememberMe || false })
    await handleSuccess()
  } catch (e: unknown) {
    submitting.value = false
    const message = e instanceof Error ? localizeError(e, t) : t('auth.loginFailed')
    formError.value = message
    notify.error(t('common.error'), { description: message })
  }
}

async function handleMagicLink(email: string) {
  try {
    await loginWithMagicLink(email, state.value.redirectTo)
    magicLinkSent.value = true
    magicLinkEmail.value = email
    notify.success(t('auth.checkYourInbox'), { description: t('auth.magicLinkSentDescription') })
  } catch (e: unknown) {
    const message = e instanceof Error ? localizeError(e, t) : t('auth.magicLinkFailed')
    formError.value = message
    notify.error(t('common.error'), { description: message })
  }
}

// ── Register ──────────────────────────────────────────────────────────────────

const minPasswordLength = 8

const registerFields = computed<AuthFormField[]>(() => [
  { name: 'name', type: 'text', label: t('forms.fullName'), placeholder: t('auth.placeholders.name'), required: true },
  { name: 'email', type: 'email', label: t('auth.email'), placeholder: 'you@example.com', required: true, readonly: !!state.value.prefillEmail },
  { name: 'password', type: 'password', label: t('auth.password'), placeholder: t('auth.placeholders.atLeastChars', { min: minPasswordLength }), required: true },
  { name: 'confirmPassword', type: 'password', label: t('auth.confirmPassword'), placeholder: t('auth.placeholders.confirmPassword'), required: true }
])

const registerFormRef = useTemplateRef('registerForm')

// Prefill email when the register form renders with a prefillEmail (e.g. from invitation)
watch(registerFormRef, (ref) => {
  if (ref?.state && state.value.prefillEmail) {
    ref.state.email = state.value.prefillEmail
  }
})

const registerSubmitButton = computed(() => ({
  label: t('auth.createAccount'),
  loading: submitting.value,
  block: true
}))

function validateRegister(formState: Record<string, unknown>) {
  const errors: { name: string, message: string }[] = []
  if (!formState.name) errors.push({ name: 'name', message: t('errors.requiredField') })
  if (!formState.email) errors.push({ name: 'email', message: t('errors.requiredField') })
  else if (!/^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(formState.email as string))
    errors.push({ name: 'email', message: t('errors.invalidEmail') })
  if (!formState.password) errors.push({ name: 'password', message: t('errors.requiredField') })
  else if ((formState.password as string).length < minPasswordLength)
    errors.push({ name: 'password', message: t('errors.minLength', { params: { min: minPasswordLength } }) })
  if (formState.password !== formState.confirmPassword)
    errors.push({ name: 'confirmPassword', message: t('errors.passwordMismatch') })
  return errors
}

async function onRegisterSubmit(event: FormSubmitEvent<{ name: string, email: string, password: string }>) {
  formError.value = null
  submitting.value = true
  try {
    const { requiresVerification } = await register({
      name: event.data.name,
      email: event.data.email,
      password: event.data.password,
      // The verify link lands back here (e.g. the invite page), signed in (#3141)
      callbackURL: state.value.redirectTo
    })
    if (requiresVerification) {
      // Not signed in yet: show "check your email" instead of the welcome (#3141)
      verificationEmail.value = event.data.email
      verificationSent.value = true
      submitting.value = false
      return
    }
    notify.success(t('auth.accountCreated'), { description: t('auth.accountCreatedDescription') })
    await handleSuccess()
  } catch (e: unknown) {
    submitting.value = false
    const message = e instanceof Error ? localizeError(e, t) : t('auth.registrationFailed')
    formError.value = message
    notify.error(t('common.error'), { description: message })
  }
}

// ── Forgot password ───────────────────────────────────────────────────────────

// Sign-up that needs a verified e-mail first (crouton-email installed, #3141)
const verificationSent = ref(false)
const verificationEmail = ref('')

const emailSent = ref(false)
const sentEmail = ref('')

const forgotPasswordFields = computed<AuthFormField[]>(() => [
  { name: 'email', type: 'email', label: t('auth.email'), placeholder: 'you@example.com', required: true }
])

const forgotPasswordSubmitButton = computed(() => ({
  label: t('auth.sendResetLink'),
  loading: submitting.value,
  block: true
}))

// Catch a typo (e.g. `name@domain` with no TLD) before sending: the browser's
// type="email" accepts it, the server refuses it, and the catch below would
// then show "check your inbox" for a mail that never left (#5434).
function validateForgotPassword(formState: Record<string, unknown>) {
  const errors: { name: string, message: string }[] = []
  const email = formState.email as string | undefined
  if (!email) errors.push({ name: 'email', message: t('errors.requiredField') })
  else if (!isValidEmail(email)) errors.push({ name: 'email', message: t('errors.invalidEmail') })
  return errors
}

// Both branches look identical, so the screen never reveals whether an
// account exists for the address (#5434).
async function onForgotPasswordSubmit(event: FormSubmitEvent<{ email: string }>) {
  submitting.value = true
  formError.value = null
  try {
    await forgotPassword(event.data.email)
    emailSent.value = true
    sentEmail.value = event.data.email
    notify.success(t('auth.emailSent'), { description: t('auth.resetLinkIfAccountExists') })
  } catch (e: unknown) {
    // No answer at all (#5941): say so instead of a "check your inbox" for a
    // request that never arrived. Reveals nothing about the account.
    if (isRequestTimeoutError(e)) {
      const message = localizeError(e, t)
      formError.value = message
      notify.error(t('common.error'), { description: message })
      return
    }
    // Don't reveal if email exists — always show success
    emailSent.value = true
    sentEmail.value = event.data.email
    notify.success(t('auth.emailSent'), { description: t('auth.resetLinkIfAccountExists') })
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="isOpen"
    :title="modalTitle"
    :dismissible="state.dismissible === true"
    :close="state.dismissible === true"
    :ui="{ overlay: 'z-[60]', content: 'z-[60] sm:max-w-md', title: 'sr-only' }"
  >
    <template #content>
      <div class="p-6">
        <div v-if="showGoHome" class="mb-2 flex justify-end">
          <UButton
            variant="ghost"
            color="neutral"
            size="xs"
            icon="i-lucide-arrow-left"
            @click="handleGoHome"
          >
            {{ t('auth.goHome') }}
          </UButton>
        </div>
        <Transition
          mode="out-in"
          enter-active-class="transition-all duration-200 ease-out"
          enter-from-class="opacity-0 translate-x-2"
          leave-active-class="transition-all duration-150 ease-in"
          leave-to-class="opacity-0 -translate-x-2"
        >
        <!-- ── Login ──────────────────────────────────────────────────── -->
        <div
          v-if="state.mode === 'login'"
          key="login"
        >
          <!-- Magic link sent -->
          <div
            v-if="magicLinkSent"
            class="space-y-6"
          >
            <div class="text-center">
              <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                <UIcon
                  name="i-lucide-mail-check"
                  class="h-6 w-6 text-primary"
                />
              </div>
              <h2 class="mt-4 text-xl font-semibold text-highlighted">
                {{ t('auth.checkYourInbox') }}
              </h2>
              <p class="mt-2 text-muted">
                {{ t('auth.magicLinkSentTo') }} <span class="font-medium text-highlighted">{{ magicLinkEmail }}</span>
              </p>
            </div>
            <UButton
              variant="outline"
              color="neutral"
              block
              @click="magicLinkSent = false; showMagicLink = false"
            >
              {{ t('auth.backToSignIn') }}
            </UButton>
          </div>

          <!-- Login form -->
          <template v-else>
            <UAuthForm
              ref="loginForm"
              :fields="loginFields"
              :providers="hasPassword ? oauthButtons : []"
              :submit="loginSubmitButton"
              :disabled="submitting"
              :title="showMagicLink ? t('auth.signInWithMagicLink') : t('auth.welcomeBack')"
              :icon="showMagicLink ? 'i-lucide-wand-2' : 'i-lucide-lock'"
              :separator="hasPassword && oauthButtons.length > 0 ? t('auth.or') : undefined"
              @submit="onLoginSubmit"
            >
              <template #description>
                <template v-if="showMagicLink">
                  {{ t('auth.magicLinkDescription') }}
                </template>
                <template v-else-if="!inviteOnly">
                  {{ t('auth.dontHaveAccount') }}
                  <UButton
                    variant="link"
                    size="md"
                    class="p-0"
                    @click="authModal.setMode('register')"
                  >
                    {{ t('auth.signUp') }}
                  </UButton>
                </template>
              </template>

              <template
                v-if="!showMagicLink && hasPassword"
                #password-hint
              >
                <UButton
                  variant="link"
                  size="md"
                  class="p-0"
                  tabindex="-1"
                  @click="authModal.setMode('forgot-password')"
                >
                  {{ t('auth.forgotPassword') }}
                </UButton>
              </template>

              <template
                v-if="formError"
                #validation
              >
                <UAlert
                  color="error"
                  icon="i-lucide-alert-circle"
                  :title="formError"
                />
              </template>

              <template
                v-if="hasMagicLink && hasPassword"
                #footer
              >
                <UButton
                  variant="link"
                  size="md"
                  class="p-0"
                  @click="showMagicLink = !showMagicLink; formError = null"
                >
                  {{ showMagicLink ? t('auth.signInWithPassword') : t('auth.signInWithMagicLink') }}
                </UButton>
              </template>
            </UAuthForm>

            <!-- OAuth only (no password) -->
            <div
              v-if="!hasPassword && oauthButtons.length > 0"
              class="space-y-6"
            >
              <div class="text-center">
                <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                  <UIcon
                    name="i-lucide-lock"
                    class="h-6 w-6 text-primary"
                  />
                </div>
                <h2 class="mt-4 text-xl font-semibold text-highlighted">
                  {{ t('auth.welcomeBack') }}
                </h2>
                <p
                  v-if="!inviteOnly"
                  class="mt-2 text-muted"
                >
                  {{ t('auth.dontHaveAccount') }}
                  <UButton
                    variant="link"
                    size="md"
                    class="p-0"
                    @click="authModal.setMode('register')"
                  >
                    {{ t('auth.signUp') }}
                  </UButton>
                </p>
              </div>
              <div class="space-y-3">
                <UButton
                  v-for="(provider, i) in oauthButtons"
                  :key="i"
                  v-bind="provider"
                  color="neutral"
                  variant="subtle"
                  block
                />
              </div>
              <UAlert
                v-if="formError"
                color="error"
                icon="i-lucide-alert-circle"
                :title="formError"
              />
            </div>
          </template>
        </div>

        <!-- ── Register ──────────────────────────────────────────────── -->
        <div
          v-else-if="state.mode === 'register'"
          key="register"
        >
          <!-- Verification e-mail sent: not signed in until the link is clicked (#3141).
               First in the chain: an invited sign-up has prefillEmail set and must still see this. -->
          <div
            v-if="verificationSent"
            class="space-y-6"
          >
            <div class="text-center">
              <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                <UIcon
                  name="i-lucide-mail-check"
                  class="h-6 w-6 text-primary"
                />
              </div>
              <h2 class="mt-4 text-xl font-semibold text-highlighted">
                {{ t('auth.verifyEmail.verifyYourEmail') }}
              </h2>
              <p class="mt-2 text-muted">
                {{ t('auth.verifyEmail.emailSentTo', { email: verificationEmail }) }}
              </p>
              <p class="mt-2 text-muted">
                {{ t('auth.verifyEmail.clickLink') }}
              </p>
            </div>
            <UButton
              color="neutral"
              variant="outline"
              block
              @click="authModal.setMode('login')"
            >
              {{ t('auth.backToSignIn') }}
            </UButton>
          </div>

          <!-- Invite-only app, no invitation in hand (#3340) -->
          <div
            v-else-if="inviteOnly && !state.prefillEmail"
            class="space-y-6"
          >
            <UAlert
              color="neutral"
              variant="subtle"
              icon="i-lucide-mail-plus"
              :title="t('auth.inviteOnly.title', { app: inviteOnlyAppName })"
              :description="t('auth.inviteOnly.description')"
            />
            <UButton
              block
              color="primary"
              @click="authModal.setMode('login')"
            >
              {{ t('auth.signIn') }}
            </UButton>
          </div>

          <UAuthForm
            v-else-if="hasPassword"
            ref="registerForm"
            :fields="registerFields"
            :providers="oauthButtons"
            :submit="registerSubmitButton"
            :validate="validateRegister"
            :disabled="submitting"
            :title="t('auth.createYourAccount')"
            icon="i-lucide-user-plus"
            :separator="oauthButtons.length > 0 ? t('auth.or') : undefined"
            @submit="onRegisterSubmit"
          >
            <template #description>
              {{ t('auth.alreadyHaveAccount') }}
              <UButton
                variant="link"
                size="md"
                class="p-0"
                @click="authModal.setMode('login')"
              >
                {{ t('auth.signIn') }}
              </UButton>
            </template>

            <template
              v-if="formError"
              #validation
            >
              <UAlert
                color="error"
                icon="i-lucide-alert-circle"
                :title="formError"
              />
            </template>

            <template #footer>
              {{ t('auth.termsAgreement') }}
              <ULink
                to="/terms"
                class="text-primary font-medium"
              >
                {{ t('auth.termsOfService') }}
              </ULink>
              {{ t('auth.and') }}
              <ULink
                to="/privacy"
                class="text-primary font-medium"
              >
                {{ t('auth.privacyPolicy') }}
              </ULink>
            </template>
          </UAuthForm>

          <!-- OAuth-only register -->
          <div
            v-else-if="oauthButtons.length > 0"
            class="space-y-6"
          >
            <div class="text-center">
              <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                <UIcon
                  name="i-lucide-user-plus"
                  class="h-6 w-6 text-primary"
                />
              </div>
              <h2 class="mt-4 text-xl font-semibold text-highlighted">
                {{ t('auth.createYourAccount') }}
              </h2>
              <p class="mt-2 text-muted">
                {{ t('auth.alreadyHaveAccount') }}
                <UButton
                  variant="link"
                  size="md"
                  class="p-0"
                  @click="authModal.setMode('login')"
                >
                  {{ t('auth.signIn') }}
                </UButton>
              </p>
            </div>
            <div class="space-y-3">
              <UButton
                v-for="(provider, i) in oauthButtons"
                :key="i"
                v-bind="provider"
                color="neutral"
                variant="subtle"
                block
              />
            </div>
            <UAlert
              v-if="formError"
              color="error"
              icon="i-lucide-alert-circle"
              :title="formError"
            />
          </div>
        </div>

        <!-- ── Forgot password ────────────────────────────────────────── -->
        <div
          v-else-if="state.mode === 'forgot-password'"
          key="forgot"
        >
          <!-- Email sent confirmation -->
          <div
            v-if="emailSent"
            class="space-y-6"
          >
            <div class="text-center">
              <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                <UIcon
                  name="i-lucide-mail-check"
                  class="h-6 w-6 text-primary"
                />
              </div>
              <h2 class="mt-4 text-xl font-semibold text-highlighted">
                {{ t('auth.checkYourInbox') }}
              </h2>
              <p class="mt-2 text-muted">
                {{ t('auth.resetLinkSentTo') }}
                <span class="font-medium text-highlighted">{{ sentEmail }}</span>
              </p>
            </div>
            <div class="space-y-3">
              <UButton
                variant="ghost"
                block
                @click="emailSent = false; sentEmail = ''"
              >
                {{ t('auth.tryAnotherEmail') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                block
                @click="authModal.setMode('login')"
              >
                {{ t('auth.backToSignIn') }}
              </UButton>
            </div>
          </div>

          <!-- Forgot password form -->
          <UAuthForm
            v-else
            :fields="forgotPasswordFields"
            :submit="forgotPasswordSubmitButton"
            :validate="validateForgotPassword"
            :disabled="submitting"
            :title="t('auth.resetYourPassword')"
            icon="i-lucide-key-round"
            @submit="onForgotPasswordSubmit"
          >
            <template #description>
              {{ t('auth.resetPasswordDescription') }}
            </template>

            <template
              v-if="formError"
              #validation
            >
              <UAlert
                color="error"
                icon="i-lucide-alert-circle"
                :title="formError"
              />
            </template>

            <template #footer>
              <UButton
                variant="link"
                size="md"
                class="p-0"
                @click="authModal.setMode('login')"
              >
                {{ t('auth.backToSignIn') }}
              </UButton>
            </template>
          </UAuthForm>
        </div>
        </Transition>
      </div>
    </template>
  </UModal>
</template>
