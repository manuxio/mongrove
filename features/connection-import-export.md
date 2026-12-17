---
title: Connection import and export
slug: connection-import-export
status: implemented
area: connections
authors: ["@manuxio"]
created: 2026-12-16
since:
issue:
pr:
superseded_by:
---

# Connection import and export

## Summary

Move saved connections between computers, teammates and tools (PROJECT.md §20): export them
as a list of connection strings or as a Mongrove connections file (JSON, never any secret),
and import them from a list of connection strings, from a Mongrove connections file or from
a Studio 3T connection export, with a preview that shows warnings and duplicates before
anything is saved.

## Problem

Setting up the same twenty connections on a new laptop, or handing a team the connections
of a project, means retyping hosts, replica set names, TLS and SSH settings by hand. People
moving from Studio 3T have the same problem with their existing connection list.

## User experience

The connection manager header (mockup 12) has **Import from Studio 3T**, **Import…**,
**Export…**, **Paste URI** and **+ New connection**. They are shown only to users who can
manage connections (desktop app; global admins in server mode).

### Export

1. **Export…** opens the export dialog: the saved connections with a checkbox each
   (all selected; "Select all" / "Select none"), grouped like the list.
2. Format, as a segmented control:
   - **Mongrove file (JSON)** (default): every setting, no secret.
   - **Connection strings**: one `mongodb://` / `mongodb+srv://` URI per line, each preceded
     by a `# <name>` comment line. A note says that SSH tunnels, environment and colours
     cannot be expressed in a URI.
3. With connection strings, the switch **Include passwords** (off by default, desktop app
   only). Turning it on shows a warning: the file will contain passwords in plain text;
   keep it safe and delete it when done.
4. **Export N connections**: in the desktop app a native save dialog asks where to write the
   file (`mongrove-connections-<date>.json` / `.txt` suggested); in server mode the browser
   downloads it. The dialog then says how many connections were exported.

### Import

1. **Import…** opens the import dialog. **Import from Studio 3T** opens the same dialog with
   a short explanation: in Studio 3T, open the Connection Manager, select the connections
   and use *Export* to save them as a JSON file; passwords are encrypted by Studio 3T and are
   never imported.
2. Source:
   - **Choose file…**: desktop: native open dialog (`.json`, `.txt`, `.uri`, all files);
     server mode: the browser's file picker (the file is read by the page and sent to the
     server, at most 1 MiB).
   - or paste connection strings in the text area and press **Preview**.
3. The format is detected: JSON with `"format": "mongrove-connections"` is a Mongrove file,
   any other JSON is read as a Studio 3T export, anything else is a list of connection
   strings.
4. **Preview** lists every connection found: checkbox, name, kind and hosts, environment
   badge, and warnings under it:
   - *Password not imported: you will be asked for it when you connect* (and the same for
     the SSH password);
   - *The connection string contains a password: it will be stored encrypted*;
   - *Options not supported, ignored: …* (URI options Mongrove does not keep, Studio 3T
     settings it cannot map);
   - *Authentication method not supported: … — imported without authentication*;
   - *File not available here, removed: …* (a TLS/SSH file path that cannot be used: an
     upload ref in the desktop app, a local path in server mode);
   - *SSH tunnel turned off: its private key file must be chosen again*.
   Lines or entries that could not be read are listed below with their line or entry number
   and the reason (invalid connection string, missing host…).
5. Duplicates — a connection with the same name, or with the same hosts (or the same
   connection string), as a saved one — show *Already saved as "…"* and a choice:
   **Skip** (default), **Import as a copy** (renamed `Name (2)`) or **Replace** (the saved
   connection takes the imported hosts, authentication, TLS, SSH and read preference; it
   keeps its name, id, access assignments, MCP settings and the stored secrets that the
   import does not bring; environment, colour, protection, group and timeout are replaced
   only by a Mongrove file, because connection strings and Studio 3T exports do not carry
   them — replacing must never silently drop a production connection's protection).
6. **Import N connections** saves the selected ones; the dialog shows how many were
   imported, replaced and skipped. **Back** returns to the source step.

Empty and error states: "No connections found in this file", "The file is not valid JSON",
"The file is larger than 1 MiB", "This preview expired, open the file again".

### Missing secrets on first connection

When a saved connection has a user name but no stored password (or an SSH tunnel with
password authentication but no stored SSH password), **Connect** in the connection manager
first opens a small dialog asking for them, with **Save and connect** (stored encrypted, like
in the connection dialog), **Connect without** and **Cancel**. Only users who can manage
connections see it; in server mode normal users never know which secrets are stored.

## Behaviour details

### Connection strings (import)

- One per line; blank lines are ignored; lines starting with `#` are comments. A comment line
  right before a URI names that connection (that is how the export writes names).
- A line may also be `<name> <uri>` (name, then whitespace, `=` or `,`, then the URI).
- Each URI is parsed by the same parser as **Paste URI** (`src/shared/connections/uri.ts`):
  `mongodb+srv://` becomes a connection-string connection; one host without `replicaSet`
  becomes direct; `replicaSet` becomes a replica set with the seed list; several hosts without
  a replica set (mongos) become a connection-string connection.
- URI options other than `replicaSet`, `authSource`, `authMechanism`,
  `authMechanismProperties`, `tls`/`ssl`,
  `tlsInsecure`, `tlsAllowInvalidCertificates`, `tlsAllowInvalidHostnames`, `tlsCAFile`,
  `tlsCertificateKeyFile`, `tlsCertificateKeyFilePassword`, `readPreference` and
  `directConnection` are listed as ignored for direct and replica set connections. A
  connection-string connection keeps only the allowed options in its URI; the TLS,
  authentication and read preference options become settings (so the file rule below applies
  to `tlsCAFile` and `tlsCertificateKeyFile` too) (features/connections-and-querying.md,
  "URI options").
- A URI with an option Mongrove does not support (`proxyHost`, `tlsCRLFile`…) is reported as
  `errors:uri.unsupportedOption`, with the option names as detail, and not imported.
- A password in the URI (and `tlsCertificateKeyFilePassword`, and the AWS session token of
  `authMechanismProperties`) is imported as an encrypted secret and never shown again; the
  stored URI has no password and no secret option (features/auth-mechanisms.md).
- Invalid lines are reported with their line number and the parser's error; the others are
  still imported.
- Default name: the first host.

### Connection strings (export)

- Direct: `mongodb://host:port/?directConnection=true`; replica set:
  `mongodb://h1:p1,h2:p2/?replicaSet=rs`; connection-string connections: their URI, with the
  options below added only when the URI does not have them already.
- Options written when they differ from the default: `authSource`, `authMechanism` (not
  for `DEFAULT`), `authMechanismProperties` (features/auth-mechanisms.md), `tls=true` (`tls=false` for an SRV connection without TLS),
  `tlsAllowInvalidCertificates`, `tlsAllowInvalidHostnames`, `tlsCAFile`,
  `tlsCertificateKeyFile` (only when the key is in the same file; never an `upload:` ref),
  `readPreference`.
- The user name is always written (it is not a secret, and without it the authentication
  settings would be lost). The password (or AWS secret key and session token) only with
  **Include passwords**, desktop only. Key
  passphrases and SSH secrets are never written.

### Mongrove connections file

```json
{
  "format": "mongrove-connections",
  "version": 1,
  "exportedAt": "2026-12-16T10:00:00.000Z",
  "connections": [ { "name": "…", "kind": "replicaSet", "hosts": [ … ], … } ]
}
```

- Each entry is a connection configuration without `id`, `createdAt`, `lastConnectedAt` and
  `mcp`: name, group, kind, hosts, replica set name, URI (never with a password), auth
  mechanism/user/authSource, TLS options with file paths, SSH settings (host, port, user,
  method, private key path), read preference, default query timeout and the whole
  appearance (environment, colour, workspace colour, warning bar, read-only by default,
  typed confirmation).
- It never contains passwords or passphrases: they are not part of the configuration.
- Import validates every entry with the same validator as saved connections; an invalid
  entry is reported (with the field) and skipped. A newer `version` is refused.
- Imported connections get a new id; MCP exposure starts hidden (features/mcp-server.md).

### Studio 3T export (best effort)

Studio 3T does not document its connection export format, so the parser is tolerant: it
looks for connection-like objects anywhere in the JSON (a top-level array, a
`connections`-like array, folders with nested connections), matches keys case-insensitively
ignoring `_`/`-`, and accepts both flat keys and nested `auth`/`ssl`/`ssh` sections. Mapped
fields (any of the listed keys):

| Mongrove | Studio 3T keys accepted |
|---|---|
| name | `connectionName`, `name`, `alias`, `label`, `title` |
| group | the enclosing folder's name, or `folder`, `folderName`, `group`, `groupName` |
| connection string | `connectionString`, `uri`, `url`, `mongoUri` (credentials dropped) |
| kind | `connectionType`, `type`, `mode`: *replica…* → replica set, *srv*/*dns* → SRV, *direct*/*standalone*/*single* → direct; otherwise from the hosts |
| hosts | `serverName`/`host`/`hostname`/`address`/`serverHost` + `serverPort`/`port`, or a list in `members`, `replicaSetMembers`, `hosts`, `servers`, `seeds`, `seedList` (objects or `host:port` strings) |
| SRV | `srv`, `useSrv`, `srvRecord`, `dnsSeedList` (true) |
| replica set | `replicaSetName`, `replicaSet`, `rsName`, `setName` |
| auth | section `authentication`/`auth`/`credentials`, keys `authenticationMode`, `authMode`, `authMechanism`, `mechanism`, `authType` (inside a section also `mode`, `type`, `method`); user `userName`, `username`, `user`, `login`; database `authDatabase`, `authDb`, `authSource`, `authenticationDatabase` |
| TLS | section `ssl`/`tls`/`sslOptions`/`tlsOptions`/`sslSettings`, keys `sslEnabled`, `useSsl`, `tlsEnabled`, `useTls`, `enabled`; `allowInvalidHostnames`, `sslAllowInvalidHostnames`, `invalidHostnameAllowed`; `allowInvalidCertificates`, `sslAllowInvalidCertificates`, `acceptAnyCertificate`, `trustAllCertificates`; CA `caFile`, `sslCaFile`, `rootCaFile`, `caCertificateFile`, `certificateAuthorityFile`; client certificate `clientCertificateFile`, `sslPemKeyFile`, `pemKeyFile`, `certificateKeyFile`, `clientCertFile`; separate key `clientKeyFile`, `sslKeyFile` |
| SSH | section `ssh`/`sshTunnel`/`sshSettings`/`sshOptions`, keys `sshTunnelEnabled`, `sshEnabled`, `useSsh`, `useSshTunnel`, `enabled`; host `sshAddress`, `sshHost`, `sshServer`, `sshHostname`, `host`, `address`; `sshPort`/`port`; user `sshUser`, `sshUserName`, `user`, `username`; method `sshAuthMode`, `sshAuthMethod`, `sshAuthType`, `authMode`, `authMethod`, `authType` (*key* → private key, otherwise password); key `sshPrivateKeyFile`, `sshKeyFile`, `privateKeyFile`, `privateKey`, `identityFile`, `keyFile` |
| read preference | `readPreference`, `readPref` (`PRIMARY_PREFERRED`, `secondary preferred`… normalised) |

- Authentication modes: none / *basic* / *default* / *scram* / *legacy* / *MONGODB-CR* map
  to the default mechanism, *SCRAM-SHA-1* / *SCRAM-SHA-256* to themselves; anything else
  (X.509, Kerberos, LDAP, AWS, OIDC) is not supported: the connection is imported without
  authentication and a warning says so.
- Passwords (`password`, encrypted or not), SSH passwords and passphrases and certificate
  passphrases are **never** imported: a warning says they will be asked for.
- Unknown keys are ignored. The `.3T` configuration folder itself is not read (its format is
  internal to Studio 3T); export the connections to a file in Studio 3T first.

### File paths and server mode

- Connection strings in a Mongrove file written by an older version are converted like saved
  ones: TLS and authentication options become settings (then the rules below apply), secrets
  in them are discarded, entries with unsupported options are reported as invalid.

- Desktop: `upload:` refs (from a server export) are removed with a warning.
- Server mode: only `upload:` refs of files that exist on this server are kept; local paths
  are removed with a warning, because the server must never read files chosen by a path
  (features/server-mode.md). A separate key file without its certificate is removed too.
- An SSH tunnel with private key authentication whose key file was removed is turned off,
  with a warning, so that the connection stays valid; choose the key and turn it back on.

### Limits

- Files and pasted text: at most 1 MiB; at most 500 connections per import.
- A preview is kept by the main process (server: per admin) for 15 minutes and used once;
  at most 20 previews are kept, the oldest are dropped.

## Translations

New namespace `connectionTransfer` (dialog texts, warnings) and error codes under
`errors:transfer.*`. Not translated: `mongodb://` / `mongodb+srv://`, URI option names
(`replicaSet`, `authSource`…), file extensions, "Studio 3T" (a product name).

## Safety

- Nothing is changed before **Import** is pressed in the preview; **Replace** must be chosen
  per duplicate (the default is Skip).
- Secrets: the Mongrove file never contains any; connection-string export contains passwords
  only after an explicit opt-in with a warning, in the desktop app only (a server admin
  cannot download the passwords stored on the server). The file location is always chosen
  by the user (native save dialog / browser download). Passwords found in an imported URI
  never reach the renderer: the preview carries only the configuration and warnings; the
  secrets stay in the main process (server: in memory, per admin) until the import is
  applied, then go through `safeStorage` / the server's encryption. Files are read and
  written by main; the renderer never gets a path's content except what it read itself in
  server mode.
- Server mode: preview, import and export are global-admin channels; opening a native file
  dialog is denied. Imported connections are not assigned to anyone.
- Protected connections are not special here: importing does not touch databases.

## Data and compatibility

- No new settings or files. Connections are saved through the normal connection store and
  secret store.
- No BSON values are involved.

## Implementation notes

- `src/shared/connections/transfer/`: pure parsers and builders (`uri-list.ts`,
  `mongrove-file.ts`, `studio3t.ts`, `detect.ts`), shared types in
  `src/shared/types/connection-transfer.ts`.
- `src/main/services/connections/connection-transfer.ts`: `ConnectionTransferService`
  (previews with duplicates and the file-path policy, apply, export content).
- IPC domain `connectionTransfer` (`openImportFile`, `preview`, `apply`, `export`):
  `src/main/ipc/connection-transfer.ts` (validators, desktop handlers with injected native
  dialogs), server handlers in `src/server/ipc/register-server-ipc.ts`, policy `admin`
  (`openImportFile`: `denied`).
- Renderer: `src/renderer/src/features/connections/transfer/` (import dialog, preview list,
  export dialog, missing secrets dialog).

## Tests

- Parsers: URI lists (SRV, replica sets, options, names from comments and prefixes, invalid
  lines), Mongrove JSON round trip and validation, Studio 3T fixtures written for these tests
  (direct with SCRAM, replica set with TLS files, SSH with key and with password, SRV,
  unsupported authentication, folders, encrypted passwords never imported).
- Exports never contain secrets unless opted in.
- Service: previews, duplicates by name and host, skip / rename / replace, secrets applied
  encrypted, expiry and ownership of previews, file-path policy per mode.
- IPC validation and the channel policy.

## Alternatives considered

- Parsing in the renderer: rejected, because passwords found in URIs would have to travel
  back to main anyway and the preview needs the saved connections and the upload store.
- Exporting passwords encrypted with a user passphrase: more complex, and PROJECT.md §20 asks
  for files without secrets; the plain-text URI opt-in covers the "give me my connection
  strings back" case on the desktop.

## Changelog

- 2026-12-16 — first version (@manuxio)
- 2026-12-17 — connection strings carry every authentication mechanism of features/auth-mechanisms.md: `authMechanismProperties` is kept and parsed, the AWS session token is a secret like the password (written only with **Include passwords**) (@manuxio)
- 2026-12-17 — security: TLS files, secrets and authentication options in connection strings
  become settings or secrets, also for connection-string connections; unsupported options
  (proxies, revocation lists…) are refused with the option names (@manuxio)
