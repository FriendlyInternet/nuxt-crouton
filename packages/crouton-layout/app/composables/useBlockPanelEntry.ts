import { computed, onBeforeUnmount, ref } from 'vue'

/**
 * One `'block'` entry in the page panel stack (#5015, extracted for #5532).
 *
 * Shared by `CroutonLayoutResponsiveRenderer` (a folded pane opened over the page) and
 * `CroutonLayoutBlockPanel` (a block opened from a page button). The stack entry is the
 * source of truth: `panelOpen` follows its `isOpen`, and setting it to `false` closes the
 * entry (✕, Esc, scrim all go through it). `onAfterLeave` removes the entry once the
 * panel's exit motion ends; unmounting the caller removes it too.
 *
 * - `openEntry(title)` pushes a new entry and returns its id, or `null` when the stack
 *   is full (`openBlockPanel` already warns). It does NOT reuse an open entry — callers
 *   that want reuse check `panelEntry.value?.isOpen` first.
 * - `remove()` drops the entry (if any) without waiting for a leave motion.
 */
export function useBlockPanelEntry() {
  const { openBlockPanel, close: closeEntry, removeState, croutonStates } = useCrouton()

  /** This caller's `'block'` entry in the panel stack, while its page panel exists. */
  const panelId = ref<string | null>(null)
  const panelEntry = computed(() => (panelId.value ? croutonStates.value.find(s => s.id === panelId.value) : undefined))
  const panelOpen = computed({
    get: () => !!panelEntry.value?.isOpen,
    set: (v: boolean) => { if (!v && panelId.value) closeEntry(panelId.value) },
  })
  // Same count as Form.vue's `levelOf`: slideover + block entries before it.
  const panelLevel = computed(() => {
    const i = croutonStates.value.findIndex(s => s.id === panelId.value)
    if (i < 0) return 0
    return croutonStates.value
      .slice(0, i)
      .filter(s => s.containerType === 'slideover' || s.containerType === 'block' || !s.containerType)
      .length
  })

  function openEntry(title: string): string | null {
    // A stale id (its entry was reset away and the panel never left) is dropped first.
    if (panelId.value) removeState(panelId.value)
    panelId.value = openBlockPanel(title)
    return panelId.value
  }
  function close() {
    if (panelId.value) closeEntry(panelId.value)
  }
  function onAfterLeave() {
    if (panelId.value) removeState(panelId.value)
    panelId.value = null
  }
  function remove() {
    if (panelId.value) removeState(panelId.value)
  }
  onBeforeUnmount(remove)

  return { panelId, panelEntry, panelOpen, panelLevel, openEntry, close, onAfterLeave, remove }
}
