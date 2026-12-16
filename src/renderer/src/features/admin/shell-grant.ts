import type { AdminGroup, AssignmentSubject, KnownUser } from '@shared/types/auth'

/**
 * The users and groups after granting (true) or revoking (false) SmartShell to a subject, as
 * the server computes it (features/smartshell.md, rule 6): a user's effective permission is
 * admin, their own grant or the grant of one of their groups. Used for optimistic updates;
 * the server's lists replace the result afterwards.
 */
export function withShellGrant(
  users: readonly KnownUser[],
  groups: readonly AdminGroup[],
  subject: AssignmentSubject,
  granted: boolean
): { users: KnownUser[]; groups: AdminGroup[] } {
  const nextGroups = groups.map((g) =>
    subject.kind === 'group' && g.id === subject.id && g.managed ? { ...g, smartShell: granted } : g
  )
  const grantedGroups = new Set(nextGroups.filter((g) => g.smartShell).map((g) => g.id))
  const nextUsers = users.map((u) => {
    const smartShell = subject.kind === 'user' && u.sub === subject.sub ? granted : u.smartShell
    const canUseShell = u.isAdmin || smartShell || u.groups.some((ref) => grantedGroups.has(ref.id))
    return smartShell === u.smartShell && canUseShell === u.canUseShell
      ? u
      : { ...u, smartShell, canUseShell }
  })
  return { users: nextUsers, groups: nextGroups }
}

/** The current grant of a subject (users: their own grant, not through a group). */
export function shellGrantOf(
  users: readonly KnownUser[],
  groups: readonly AdminGroup[],
  subject: AssignmentSubject
): boolean {
  return subject.kind === 'user'
    ? users.find((u) => u.sub === subject.sub)?.smartShell === true
    : groups.find((g) => g.id === subject.id)?.smartShell === true
}

/** Saving key of a subject's SmartShell grant (`AdminState.saving`). */
export function shellSavingKey(subject: AssignmentSubject): string {
  return JSON.stringify(['shell', subject.kind, subject.kind === 'user' ? subject.sub : subject.id])
}
