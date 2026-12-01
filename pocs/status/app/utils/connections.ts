/**
 * The status app's Connections page helper (#4715): list the caller's own connections
 * and revoke one. Uses crouton-auth's sign-in endpoints; no Nuxt imports, so it is
 * tested without booting Nuxt (`tests/connections.test.ts`).
 */

export interface Connection {
  id: string
  name: string
  createdAt: string
}

export type Fetcher = (
  url: string,
  opts?: { method?: string, body?: unknown, query?: Record<string, string> }
) => Promise<unknown>

interface ConsentRow { id: string, clientId: string, createdAt: string | Date }

/** `GET /api/auth/oauth2/get-consents` (only the caller's), one row each, named by its client. */
export async function listConnections(fetcher: Fetcher): Promise<Connection[]> {
  const consents = (await fetcher('/api/auth/oauth2/get-consents') as ConsentRow[] | null) ?? []
  return Promise.all(consents.map(async c => ({
    id: c.id,
    name: await clientName(c.clientId, fetcher),
    createdAt: new Date(c.createdAt).toISOString()
  })))
}

async function clientName(clientId: string, fetcher: Fetcher): Promise<string> {
  try {
    const client = await fetcher('/api/auth/oauth2/public-client', { query: { client_id: clientId } }) as { client_name?: unknown } | null
    return typeof client?.client_name === 'string' && client.client_name ? client.client_name : clientId
  }
  catch {
    return clientId
  }
}

/** `POST /api/auth/oauth2/delete-consent { id }` for exactly that connection. */
export async function revokeConnection(id: string, fetcher: Fetcher): Promise<void> {
  await fetcher('/api/auth/oauth2/delete-consent', { method: 'POST', body: { id } })
}
