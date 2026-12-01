import { connectDevframe } from 'devframe/client'
import { pollWhileVisible } from './poll'

function table(rows: unknown): string {
  const list = Array.isArray(rows) ? rows : (rows as any)?.data ?? (rows as any)?.operations ?? (rows as any)?.collections ?? []
  if (!list.length) return '<em>none</em>'
  const cols = [...new Set(list.flatMap((r: any) => Object.keys(r ?? {})))] as string[]
  const esc = (s: unknown) => String(typeof s === 'object' ? JSON.stringify(s) : s ?? '').replace(/</g, '&lt;')
  return `<table><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${
    list.map((r: any) => `<tr>${cols.map(c => `<td>${esc(r?.[c])}</td>`).join('')}</tr>`).join('')}</table>`
}

// Load OUR descriptor explicitly. Inside the DevTools dock iframe, a bare
// connectDevframe() reuses the connection the DevTools hub published on the
// parent window (same origin), so our crouton-df:* calls went to the hub, which
// does not know them, and the panel stayed on "loading…" forever.
const connectionMeta = await fetch('./__connection.json').then(r => r.json())
const rpc = await connectDevframe({ connectionMeta })
const call = rpc.call as (name: string, ...args: unknown[]) => Promise<unknown>
document.getElementById('collections')!.innerHTML = table(await call('crouton-df:list-collections'))
const refreshOperations = async () => {
  document.getElementById('operations')!.innerHTML = table(await call('crouton-df:list-operations', {}))
}
await refreshOperations()
// Re-fetch while the dock is open so a new create shows up without a reload.
pollWhileVisible(refreshOperations, 2000)
