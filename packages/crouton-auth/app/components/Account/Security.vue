<script setup lang="ts">
/**
 * Account Security section — two-factor setup and passkeys, each shown only
 * when the feature is enabled, with a separator when both are.
 *
 * @example
 * ```vue
 * <AccountSecurity />
 * ```
 */
const { hasPasskeys, has2FA } = useAuth()

const showSeparator = computed(() => has2FA.value && hasPasskeys.value)
</script>

<template>
  <div class="space-y-8">
    <AccountTwoFactorSetup v-if="has2FA" />
    <USeparator v-if="showSeparator" />
    <AccountPasskeyManager v-if="hasPasskeys" />
  </div>
</template>
