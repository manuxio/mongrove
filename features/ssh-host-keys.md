---
title: SSH host key verification
slug: ssh-host-keys
status: implemented
area: connections
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# SSH host key verification

## Summary

Connections through an SSH tunnel check the SSH server's host key against a known-hosts
store, with trust on first use: the first connection shows the key's type and SHA-256
fingerprint and asks the user to trust it; later connections with the same key go through
silently, and a different key refuses the connection as a possible man-in-the-middle.

## Problem

Until now every SSH server key was accepted. Anyone able to redirect the traffic to the
SSH host (a hostile network, a poisoned DNS entry) could impersonate it, read the SSH
password or the forwarded MongoDB traffic, and the user would never know.

## User experience

- **First connection through an SSH host** (Connect, Reconnect, session restore, opening a
  history entry, Test connection): a dialog *Trust this SSH host?* shows the host and port,
  the key type (`ssh-ed25519`, `ecdsa-sha2-nistp256`, `ssh-rsa`…) and the fingerprint
  (`SHA256:…`, the format `ssh-keygen -lf` prints), with a hint to compare it with the one
  the server's administrator gives. Buttons: *Cancel* and *Trust and connect* (*Trust and
  test* from the connection dialog). After trusting, the connection (or test) runs again by
  itself. Cancel leaves the connection in error with "The SSH host key is not trusted yet".
- **Changed key**: the connection is refused. A dialog *Warning: the SSH host key has
  changed* explains in a red frame that someone may be intercepting the connection (or that
  the server was reinstalled), and shows the trusted key and the key presented now. *Cancel*
  has the focus; *Replace key and connect* (danger) stays disabled until the user ticks "I
  have checked the new fingerprint with the server's administrator and want to replace the
  trusted key". Cancel leaves the connection in error with the same warning in the tree
  and tabs.
- **Settings › Connections › Trusted SSH host keys** lists every trusted key (host:port, key
  type, fingerprint, date) with *Remove* (asks for confirmation). A removed host is asked
  about again on its next connection. Empty state: "No SSH host key is trusted yet…".
- **Server mode**: only admins can trust, replace or remove keys. Other users see the same
  dialog with the key and "Only an administrator can trust SSH host keys. Ask an
  administrator to connect once and check this key.", and a *Close* button; the list in
  Settings is shown without *Remove*.

## Behaviour details

- Keys are stored per SSH host **and port**, host names compared case-insensitively, exactly
  as written in the connection (no DNS resolution). Two names of the same server are two
  entries.
- The key is checked during the SSH handshake, **before authentication**: no password or
  key signature is sent to a host whose key is not trusted.
- A key is trusted only if that host presented it to Mongrove in the last 15 minutes (the
  failed attempt that showed the dialog); otherwise `sshHostKeys:trust` fails with "The SSH
  host has not presented this key recently. Try again to see its current key." This
  way only a key really seen can be stored.
- Replacing a trusted key requires `replace: true` in the request (sent only by the
  confirmed danger button); without it the request fails with `errors:ssh.hostKeyMismatch`.
- Trusting the key that is already trusted succeeds without changes (two windows answering
  the same prompt).
- Several prompts at the same time (several connections through new hosts) are shown one at
  a time; two attempts waiting for the same key share one prompt.
- The MCP server (features/mcp-server.md) never trusts keys: a connection it opens through an
  unknown or changed host fails with the same error until a user trusts the key.

### How the prompt reaches the window (desktop and server mode)

The same IPC round trip in both modes, without a server-initiated event:

1. `connections:connect` / `reconnect` / `test` resolves with an error status whose
   `error.code` is `errors:ssh.hostKeyUnknown` or `errors:ssh.hostKeyMismatch` and whose
   `error.hostKey` carries host, port, key type and fingerprint (and, for a mismatch, the
   trusted key's type and fingerprint).
2. The renderer that made the call shows the dialog (status events of other windows carry
   the key too, but only the caller asks).
3. On *Trust* it calls `sshHostKeys:trust` (with `replace: true` for a changed key), then
   repeats the call once.

## Translations

New keys in `connections` (`hostKey.*` for the dialog, `hostKeys.*` for the list), `settings`
(`sshHostKeys.title`, `sshHostKeys.hint`) and `errors` (`ssh.hostKeyUnknown`,
`ssh.hostKeyMismatch`, `ssh.hostKeyNotPresented`). Key types and fingerprints are technical
values and are shown as they are.

## Safety

- No data changes in MongoDB. Trusting and replacing keys is a security decision: replacing
  needs an explicit confirmation (checkbox, then danger button); removing asks too.
- Server mode: `sshHostKeys:trust` and `sshHostKeys:remove` are admin-only (channel policy);
  `sshHostKeys:list` is open to signed-in users because the keys are public.

## Data and compatibility

- New file `known-hosts.json` in the app data folder (server mode: the data folder),
  written atomically: `{ version: 1, hosts: [{ host, port, keyType, fingerprint, addedAt }] }`.
  Keys are public: no `safeStorage`. Invalid or duplicate entries are skipped on load; a
  missing or corrupted file means no trusted key.
- Existing SSH connections are asked about once after the update (no key was stored
  before).
- `ConnectionStatus.error` and `ConnectionTestResult.error` get the optional `hostKey`
  field (`ConnectionError` in `shared/types/connection.ts`).

## Implementation notes

- Main: `services/connections/known-hosts-store.ts` (`KnownHostsStore`: `check`, `trust`,
  `remove`, `list`), `ssh-tunnel.ts` (`verifyHostKey` option through ssh2's `hostVerifier`,
  `describeHostKey`), `connection-manager.ts` (required `knownHosts` dependency),
  `ipc/ssh-host-keys.ts` (`sshHostKeys:list` / `trust` / `remove`, shared by the desktop
  and the server registration).
- Renderer: `features/connections/host-keys/` (`host-key-prompt.ts` queue,
  `HostKeyDialog.tsx`, `TrustedHostKeys.tsx`); the connections store and the connection
  dialog's Test ask and retry.
- No new dependency.

## Tests

- `known-hosts-store.test.ts`: unknown and changed keys, trust with presentation and expiry,
  replace, idempotent trust, remove, sorting, persistence, invalid file entries, request
  validation.
- `ssh-tunnel.test.ts` (in-process SSH server): the verifier receives the server's key, a
  refusal is reported as it is and no authentication is attempted; fingerprint format.
- `connection-manager.test.ts`: connect refused with the key, then connected after trust;
  changed key refused until replaced; Test connection follows the same rules.
- Renderer: prompt queue, connect → prompt → retry or cancel.
- Driven in the built app with Playwright (first-use dialog, changed-key dialog, Settings
  list, light and dark).

## Alternatives considered

- **Reading `~/.ssh/known_hosts`**: would share trust with the user's SSH client, but hashed
  host names, wildcard patterns, `@cert-authority` and `@revoked` markers make it a parser
  of its own, it does not exist in server mode, and writing to it from Mongrove would be
  surprising. A store of our own is simpler and the same in both modes.
- **A server-initiated "confirm" event** (as for MCP confirmations): more moving parts for
  no gain, since the user is already waiting on the connect call.

## Changelog

- 2026-12-17 — first version (@manuxio)
