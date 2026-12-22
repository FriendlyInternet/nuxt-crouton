<script setup lang="ts">
const props = defineProps<{
  rows: { name: string; tokens: number }[]
}>()

const sorted = computed(() => [...props.rows].sort((a, b) => b.tokens - a.tokens).slice(0, 14))
const k = (n: number) => (n / 1000).toFixed(1) + 'k'
</script>

<template>
  <div class="inv">
    <table class="inv__table">
      <thead>
        <tr><th>Skill</th><th class="num">Tokens</th></tr>
      </thead>
      <tbody>
        <tr v-for="r in sorted" :key="r.name">
          <td class="inv__name">{{ r.name }}</td>
          <td class="num">{{ k(r.tokens) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="inv__caveat">
      A skill's text loads only when the skill is used, not on every run. Usage isn't counted for chats or for skills read with the shell, so this shows size only.
    </p>
  </div>
</template>

<style scoped>
.inv__table { width: 100%; border-collapse: collapse; }
th { text-align: left; color: #44515f; font-weight: 500; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; padding: 6px 8px; border-bottom: 1px solid #2a2a2a; }
td { padding: 7px 8px; border-bottom: 1px solid #1c1c1c; font-family: var(--mono); font-size: 12px; color: var(--ko-text-muted); }
.inv__name { font-family: var(--sans); color: var(--ko-text-light); }
.num { text-align: right; }
.inv__caveat { margin: 10px 0 0; font-size: 10.5px; color: var(--ko-text-label); }
</style>
