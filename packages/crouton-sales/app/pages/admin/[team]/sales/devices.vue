<script setup lang="ts">
/** @route /admin/[team]/sales/devices */
definePageMeta({ middleware: ['auth'], pageHeader: true })

const { t } = useT()
const devices = useTemplateRef<{ pair: () => void, pairing: boolean }>('devices')

// One bar (#5041): "Link a till" lives in the page bar, the component hides its own heading.
const headerActions = computed(() => [{
  label: t('sales.devices.pair'),
  icon: 'i-lucide-monitor-smartphone',
  color: 'primary' as const,
  loading: devices.value?.pairing ?? false,
  onClick: () => devices.value?.pair()
}])
</script>

<template>
  <div>
    <CroutonPageHeader :title="t('sales.sidebar.devices')" :actions="headerActions" />
    <div class="p-4 sm:p-6">
      <SalesSyncDevices ref="devices" hide-header />
    </div>
  </div>
</template>
