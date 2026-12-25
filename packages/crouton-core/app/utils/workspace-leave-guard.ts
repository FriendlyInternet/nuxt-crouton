/**
 * Workspace leave guard (#5740) — ask before the shown item of a CroutonWorkspaceLayout changes.
 *
 * The layout calls `createWorkspaceGuards()` and provides its `scope` under
 * `workspaceLeaveGuardKey`. Content inside it (e.g. the pages editor) calls
 * `useWorkspaceLeaveGuard({ hasChanges, save, label })`, which creates a `useLeaveGuard`
 * (route guard on: menu links, team switch) and adds its `confirmLeave` to the scope.
 *
 * Every exit inside the layout (select, create, close, the phone slide-over, a parent
 * `v-model` change) goes through `request(apply)`: with no guard registered `apply` runs at
 * once (synchronously, so flows see no change); otherwise each guard is asked in turn and
 * `apply` runs only when all said yes. One question at a time: a second exit while one is
 * open resolves `false` and does nothing.
 *
 * Outside a layout `useWorkspaceLeaveGuard` returns `null` and does nothing (the public
 * edit drawer). Contract: `app/utils/__tests__/workspace-leave-guard.test.ts`.
 */
import { inject, onBeforeUnmount, type InjectionKey, type MaybeRefOrGetter } from 'vue'
import { useLeaveGuard } from '../composables/useLeaveGuard'
import type { RecordFormGuard } from './record-form-guard'

export interface WorkspaceLeaveGuardScope {
  /** Add a guard; returns the function that removes it */
  add: (guard: RecordFormGuard) => () => void
}

export const workspaceLeaveGuardKey: InjectionKey<WorkspaceLeaveGuardScope> = Symbol('crouton-workspace-leave-guard')

/** The layout's side: the scope to provide, and `request` to gate a change of the shown item. */
export function createWorkspaceGuards() {
  const guards = new Set<RecordFormGuard>()
  let asking = false

  const scope: WorkspaceLeaveGuardScope = {
    add(guard) {
      guards.add(guard)
      return () => { guards.delete(guard) }
    }
  }

  async function askAll(): Promise<boolean> {
    for (const g of [...guards]) {
      if (!(await g.confirmLeave())) return false
    }
    return true
  }

  /** Run `apply` once every guard agreed; resolves whether it ran. */
  function request(apply: () => void): Promise<boolean> {
    if (guards.size === 0) {
      apply()
      return Promise.resolve(true)
    }
    if (asking) return Promise.resolve(false)
    asking = true
    return askAll()
      .then((ok) => {
        if (ok) apply()
        return ok
      })
      .finally(() => { asking = false })
  }

  return { scope, request }
}

export interface WorkspaceLeaveGuardOptions {
  /** True while the content holds changes that aren't saved */
  hasChanges: MaybeRefOrGetter<boolean>
  /** Saves the changes; settles once the save is over */
  save: () => Promise<unknown>
  /** The item's name, shown in the dialog */
  label: MaybeRefOrGetter<string>
}

/**
 * The content's side: inside a CroutonWorkspaceLayout, ask before leaving with unsaved
 * changes (in-layout exits, routes, tab close). Outside one: `null`, nothing registered.
 */
export function useWorkspaceLeaveGuard(options: WorkspaceLeaveGuardOptions) {
  const scope = inject(workspaceLeaveGuardKey, null)
  if (!scope) return null
  const g = useLeaveGuard({ hasChanges: options.hasChanges, save: options.save, label: options.label })
  const off = scope.add({ confirmLeave: g.confirmLeave })
  onBeforeUnmount(off)
  return g
}
