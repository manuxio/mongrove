import type { MongoClient } from 'mongodb'

/**
 * Kills the server operations that carry `comment` (found in `$currentOp`). Never throws:
 * without the privileges to list or kill operations, the client-side abort is all we can do.
 */
export async function killCommentedOperations(client: MongoClient, comment: string): Promise<void> {
  const admin = client.db('admin')
  try {
    const ops = await admin
      .aggregate<{ opid: unknown }>([
        { $currentOp: { localOps: true } },
        {
          $match: {
            $or: [
              { 'command.comment': comment },
              { 'cursor.originatingCommand.comment': comment },
              { 'originatingCommand.comment': comment }
            ]
          }
        },
        { $project: { opid: 1 } }
      ])
      .toArray()
    await Promise.all(
      ops.map((op) => admin.command({ killOp: 1, op: op.opid }).catch(() => undefined))
    )
  } catch {
    // No privilege to list or kill operations.
  }
}
