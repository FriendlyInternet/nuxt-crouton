import { createVNode, render, type Component } from 'vue'
import { isInsideFrame } from './frame'

/**
 * Mount an overlay component into `<body>` once, rendered with the host app's
 * context so global Nuxt UI components resolve — without the host placing
 * anything in its layout. Shared by the launcher and (later) the Annotate tool
 * overlay.
 *
 * Never mounts inside an iframe (#4701): a same-origin preview frame re-runs
 * every client plugin, so the launcher and tool overlays would show twice.
 */
export function mountOverlayInBody(component: Component, appContext: unknown, id: string): void {
  if (typeof document === 'undefined') return
  if (isInsideFrame(window)) return
  if (document.getElementById(id)) return

  const container = document.createElement('div')
  container.id = id
  // A modal layer sets body pointer-events:none, which our overlays would inherit (#4616).
  container.style.pointerEvents = 'auto'
  container.setAttribute('data-crouton-ui', '')
  // Reka hides everything outside a modal layer with aria-hidden's `hideOthers`, which skips
  // `[aria-live]` elements — so this keeps our overlay reachable by screen readers over a
  // pop-up (#4733). `off` is the non-live default: nothing new is announced.
  container.setAttribute('aria-live', 'off')
  document.body.appendChild(container)

  const vnode = createVNode(component)
  ;(vnode as { appContext?: unknown }).appContext = appContext
  render(vnode, container)
}
