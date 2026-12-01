/**
 * True when this window runs inside an iframe (#4701). A same-origin preview
 * frame (e.g. crouton-pages' /pages-preview) re-runs every client plugin, so
 * without this check each overlay would appear a second time inside the frame.
 * A cross-origin parent makes reading `top` throw — that is a frame too.
 */
export function isInsideFrame(win: Window = window): boolean {
  try {
    return win.self !== win.top
  }
  catch {
    return true
  }
}
