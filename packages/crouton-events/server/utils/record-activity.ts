import type { H3Event } from 'h3'
import { useRuntimeConfig } from 'nuxt/server'
import { getServerSession } from '@fyit/crouton-auth/server/utils/useServerAuth'
import { croutonEvents } from '../database/schema'
import { buildActivityChanges, type ActivityOperation } from './activity-changes'

export interface RecordActivityInput {
  teamId: string
  operation: ActivityOperation
  collection: string
  itemId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  /** Who did it when there is no signed-in user (e.g. a guest booking). Ignored when a session user exists. */
  actor?: { userId?: string, name?: string }
  /** What wrote it (e.g. 'nightly-task', 'mcp'). Stored as metadata.mutationSource and used as the name when nobody is known. */
  source?: string
  /** Extra details stored with the row; never overrides mutationSource. */
  metadata?: Record<string, unknown>
}

interface SessionUser { id: string, name?: string | null, email?: string | null }
interface Actor { userId: string, userName: string }

function sessionActor(user: SessionUser, snapshotUserName: boolean): Actor {
  const userName = snapshotUserName ? (user.name || user.email || 'Unknown User') : ''
  return { userId: user.id, userName }
}

/** No session: `actor.name`, else `source`, else ''. */
const inputUserName = (input: RecordActivityInput): string => input.actor?.name ?? input.source ?? ''

/** No session: `actor.userId`, else '' (no account). */
const inputUserId = (input: RecordActivityInput): string => input.actor?.userId ?? ''

function inputActor(input: RecordActivityInput): Actor {
  return { userId: inputUserId(input), userName: inputUserName(input) }
}

function readConfig(): { enabled?: boolean, snapshotUserName?: boolean } {
  return (useRuntimeConfig() as any)?.public?.croutonEvents ?? {}
}

/** Who did it: the signed-in user first, then `input.actor`, then `input.source`. */
async function resolveActor(event: H3Event | null, input: RecordActivityInput, snapshotUserName: boolean): Promise<Actor> {
  const auth = event ? await getServerSession(event) : null
  const user = auth?.user as SessionUser | undefined
  return user ? sessionActor(user, snapshotUserName) : inputActor(input)
}

async function writeActivity(event: H3Event | null, input: RecordActivityInput): Promise<void> {
  const cfg = readConfig()
  if (cfg.enabled === false) return

  const { userId, userName } = await resolveActor(event, input, cfg.snapshotUserName !== false)

  await useDB().insert(croutonEvents).values({
    id: crypto.randomUUID(),
    timestamp: new Date(),
    operation: input.operation,
    collectionName: input.collection,
    itemId: input.itemId,
    teamId: input.teamId,
    userId,
    userName,
    changes: buildActivityChanges(input.operation, input.before, input.after),
    metadata: { ...input.metadata, mutationSource: input.source ?? 'server' }
  })
}

/**
 * Write one Activité row from server code. Who did it: the signed-in user first,
 * then `input.actor`, then `input.source` (with `userId ''` meaning no account).
 * Never throws — a logging failure must not break the save that called it.
 */
export async function recordActivity(event: H3Event | null, input: RecordActivityInput): Promise<void> {
  try {
    await writeActivity(event, input)
  }
  catch (err) {
    console.error('[CroutonEvents] recordActivity failed', err)
  }
}
