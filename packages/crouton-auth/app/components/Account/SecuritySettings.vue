<script setup lang="ts">
/**
 * Account › Security section: two-factor setup and/or passkeys, whichever the
 * app has enabled. Rendered by `<AccountSettings>` for the `security` section.
 */
const { hasPasskeys, has2FA } = useAuth()
</script>

<template>
  <div class="space-y-8">
    <AccountTwoFactorSetup v-if="has2FA" />
    <USeparator v-if="has2FA && hasPasskeys" />
    <AccountPasskeyManager v-if="hasPasskeys" />
  </div>
</template>
