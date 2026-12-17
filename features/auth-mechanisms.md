---
title: Authentication mechanisms (X.509, LDAP, Kerberos, AWS IAM, OIDC)
slug: auth-mechanisms
status: implemented
area: connections
authors: ["@manuxio"]
created: 2026-12-17
since:
issue:
pr:
superseded_by:
---

# Authentication mechanisms (X.509, LDAP, Kerberos, AWS IAM, OIDC)

## Summary

Besides user and password (SCRAM), a connection can authenticate with a client certificate
(X.509), LDAP (PLAIN), Kerberos (GSSAPI), AWS IAM (MONGODB-AWS) or OpenID Connect
(MONGODB-OIDC). Each mechanism has its own fields in the connection dialog, round-trips
through connection strings and shows in the connection details.

## Problem

Only SCRAM was offered. Deployments that use certificates, a directory service, Kerberos,
cloud identities or single sign-on could not be reached at all, and pasting their connection
string failed with "authentication mechanism not supported".

## User experience

**Connection dialog › Authentication** (mockup 04). The *Authentication method* list offers:
None, Default (negotiated), SCRAM-SHA-256, SCRAM-SHA-1, X.509 certificate, LDAP (PLAIN),
Kerberos (GSSAPI), AWS IAM, OIDC. Changing the method keeps the user name; the fields below
change with it:

| Method | Fields |
|---|---|
| Default / SCRAM | Username (required), Password, Authentication database (empty = `admin`) |
| X.509 certificate | Client certificate file, Key file, Key passphrase (the same settings as the TLS tab), Certificate subject (optional) and a note. Choosing X.509 turns TLS on. |
| LDAP (PLAIN) | Username (required), Password; a line says it authenticates against `$external` |
| Kerberos (GSSAPI) | Principal (required), Password (optional: empty uses the Kerberos ticket of the computer), Service name (empty = `mongodb`), Service realm, Canonicalize host name (No / Forward lookup / Forward and reverse lookup) |
| AWS IAM | Credentials: *From the environment* (a note explains: environment variables, shared credentials file, instance or task role) or *Access key*: Access key ID (required), Secret access key, Session token (optional) |
| OIDC | Sign-in: *Workload identity* or *Browser sign-in*. Workload: Environment (Azure, Google Cloud, Kubernetes), Token resource (Azure and Google Cloud, required), Managed identity client ID (Azure, optional). Browser: Principal (optional), *Trust this server's identity provider* switch, a note. |

- Validation (shown when saving or testing, on the Authentication tab): user name where
  required, *X.509 needs TLS with a client certificate*, *Enter the token resource*.
- Secrets (password, secret access key, session token, key passphrase) use the existing
  secret fields: "•••• stored", never shown back.
- **Server mode:** OIDC offers only workload identities (the Sign-in choice is hidden); the
  notes of AWS (environment), Kerberos (ticket) and OIDC say that the identity is the one of
  the server Mongrove runs on. Certificate and key are uploads, as in the TLS tab.
- **Connection details** (manager pane): "AWS IAM · credentials from the environment",
  "AWS IAM · access key AKID…", "OIDC · workload identity (Azure)", "OIDC · browser
  sign-in", "Kerberos (GSSAPI) · user u@REALM", and so on.
- **Browser sign-in** (desktop): on connect or test, the system browser opens the identity
  provider's page; once signed in, the connection opens. Tokens stay in memory until the app
  is closed (reconnecting in the same session does not ask again while the token is valid).
- **Paste URI**, connection import and export: see below.

## Behaviour details

1. Mechanisms other than Default/SCRAM always authenticate against `$external`; their
   authentication database is neither shown nor stored.
2. X.509: TLS must be on with a client certificate; otherwise the dialog shows the error and a
   saved connection fails with `errors:connection.x509NeedsCertificate` before connecting.
   The password is never sent; an empty subject lets the server read it from the certificate.
3. LDAP: user and password are sent with SASL PLAIN (use TLS: PLAIN sends the password as is).
4. Kerberos: properties `SERVICE_NAME`, `SERVICE_REALM`, `CANONICALIZE_HOST_NAME` are sent
   only when set. Without the native `kerberos` module the connection fails with
   `errors:connection.mechanismUnavailable` ("not available in this build").
5. AWS: from the environment, the driver uses the AWS SDK credential chain of the computer
   that connects. With an access key, the key is given to the driver through a credential
   provider (driver 7 accepts no user/password for AWS). Without the AWS SDK module:
   `errors:connection.mechanismUnavailable`.
6. OIDC workload: `ENVIRONMENT` and `TOKEN_RESOURCE`; a user name only with Azure (the driver
   refuses it for the others). OIDC browser sign-in (desktop only): Authorization Code flow
   with PKCE through `@mongodb-js/oidc-plugin` (redirect to a local server, system browser);
   one plugin instance per connection, never shared between deployments. The driver only
   accepts hosts of its default list (Atlas domains, localhost) unless *Trust this server's
   identity provider* is on (`ALLOWED_HOSTS: ['*']`). Without the plugin module:
   `errors:connection.mechanismUnavailable`. Only `https` URLs, and `http` URLs to this
   computer (`localhost`, `127.0.0.1`, `[::1]`: the plugin's redirect server), are opened in
   the browser.
7. Server mode refuses the browser sign-in on save and test
   (`errors:connection.oidcBrowserUnavailable`); an imported or older configuration that uses
   it fails the same way on connect.
8. Saving drops the secrets the chosen mechanism does not use (the password with None, X.509,
   AWS from the environment or OIDC; the session token unless AWS uses an access key).
9. **SmartShell** gets its own client (features/smartshell.md) in a process with a clean
   environment and no file access. It works with SCRAM, X.509, LDAP, AWS with an access key
   (the key is passed as data) and OIDC browser sign-in (the app's current access token is
   passed; restart the shell after it expires). It refuses identities of the computer — AWS
   from the environment, Kerberos, OIDC workload — with
   `errors:shell.authMechanismUnsupported`: in server mode those would be the server's own
   credentials, which must never reach a process that runs user code.

### Connection strings

- **Parse** (Paste URI, import, the URI kind): `authMechanism` accepts every mechanism above
  (others: `errors:uri.unsupportedAuthMechanism`). `authMechanismProperties` is read
  (`KEY:value,KEY:value`, the first `:` separates key and value): `SERVICE_NAME`,
  `SERVICE_REALM`, `CANONICALIZE_HOST_NAME` (`true`/`forwardAndReverse`, `forward`,
  `false`/`none`), `ENVIRONMENT` (`azure`, `gcp`, `k8s`; missing = browser sign-in),
  `TOKEN_RESOURCE`, `AWS_SESSION_TOKEN` (becomes the session token secret). Unknown properties
  are ignored. A user in a MONGODB-AWS string means *Access key* (its password is the secret
  key); no user means *From the environment*. X.509 turns TLS on unless the string says
  `tls=false`. A stored URI never keeps `authMechanism`, `authMechanismProperties` (it may
  hold a token) or `authSource`: their values live in the connection's auth settings, so the
  Authentication tab always shows the mechanism in use (features/connections-and-querying.md,
  "URI options"). Checks such as "uses an identity of this computer" also read the mechanism
  of a string saved by an older version (`effectiveAuth`).
- **Export**: `authMechanism` for every mechanism except Default; `authSource=$external`
  for PLAIN only (the driver defaults it for the others); `authMechanismProperties` with
  the Kerberos properties that differ from the defaults and the OIDC workload environment and
  token resource. The user name is written when the mechanism has one. With **Include
  passwords** (desktop only) the password or secret access key, and the AWS session token,
  are written too. Exported strings parse back to the same settings.

## Translations

New keys in `connections` (`auth.mechanisms.*`, `auth.externalSource`, `auth.x509.*`,
`auth.kerberos.*`, `auth.aws.*`, `auth.oidc.*`, `validation.x509CertificateRequired`,
`validation.tokenResourceRequired`, `details.awsSources.*`, `details.oidcBrowser`,
`details.oidcEnvironment`), `errors` (`connection.mechanismUnavailable`,
`connection.x509NeedsCertificate`, `connection.oidcBrowserUnavailable`,
`shell.authMechanismUnsupported`) and `connectionTransfer` (`secrets.awsSecretKey`), in
English and Italian. Mechanism identifiers (SCRAM-SHA-256, GSSAPI, PLAIN, X.509, AWS IAM,
OIDC) and `$external` stay untranslated: they are the names used by MongoDB.

## Safety

- No data changes. Secrets only through the encrypted secret store; never in logs, URIs on
  disk or IPC payloads back to the renderer (only flags). Connection error messages are
  scrubbed of every stored secret, the session token included.
- Mechanisms that use an identity of the computer act, in server mode, with the server's
  identity. Only global admins create connections there (features/server-mode.md), so this is
  their decision; the dialog says it in the notes. SmartShell never receives such credentials
  (rule 9). The check covers a mechanism named only in the connection string too, and saved
  strings cannot name one any more.
- The browser sign-in lets the server choose the identity provider: the driver's host list
  limits it unless the user explicitly trusts the server.

## Data and compatibility

- `AuthConfig` gains optional `kerberos`, `aws` and `oidc` objects; `AuthMechanism` gains five
  values; `ConnectionSecrets` gains `awsSessionToken`. Older files load unchanged (a user name
  saved with "None" is dropped on load).
- Requires a server that supports the mechanism (LDAP and Kerberos: Enterprise Advanced;
  OIDC: MongoDB 7.0+ Enterprise or Atlas).

## Implementation notes

- Rules shared by everything: `src/shared/connections/auth-mechanisms.ts` (`normalizeAuth`,
  `requiresUsername`, `usesPassword`, `usesAmbientIdentity`, …).
- Validators (`validate.ts`), URI parser (`uri.ts`), exporter (`transfer/uri-list.ts`),
  missing-secret warnings, client options (`client-options.ts`, which stays pure data;
  callbacks travel as `ClientSettings.callbacks` and are applied by `auth-callbacks.ts` in main
  and in the SmartShell worker), `oidc-browser.ts` (desktop provider, created in
  `src/main/ipc/index.ts` with `shell.openExternal`), `ConnectionManager` (callbacks, server
  refusal, SmartShell settings), server save/test check.
- Renderer: `features/connections/AuthTab.tsx` and `features/connections/auth/*` (one field
  group per mechanism, `withMechanism` for defaults).
- Optional modules, loaded only when used and today present in `node_modules` as transitive
  dependencies of the mongosh packages: `kerberos` (native, loaded by the driver),
  `@aws-sdk/credential-providers` (loaded by the driver), `@mongodb-js/oidc-plugin` (loaded by
  `oidc-browser.ts` with `createRequire`, so it is not bundled). They should become direct
  dependencies so the packaged app is guaranteed to include them; when missing the mechanism
  reports `errors:connection.mechanismUnavailable`.

## Tests

- `auth-mechanisms.test.ts`: rules and normalisation.
- `client-options-auth.test.ts`: the options of every mechanism, accepted by the driver's
  parser; X.509 refusal; AWS provider; settings stay structured-clone data.
- `connection-manager-auth.test.ts` (mongodb-memory-server): SCRAM regressions (Default,
  SCRAM-SHA-256, SCRAM-SHA-1, wrong password), X.509 refusal before connecting, Kerberos
  without the module, AWS provider and OIDC callback reaching the driver, server-mode
  refusal, SmartShell settings (refusal of ambient identities, AWS key and OIDC token as
  data), error mapping.
- `oidc-browser.test.ts`: one plugin per connection, token capture, only web URLs opened,
  missing module.
- `uri-auth.test.ts`: parsing every mechanism and property, stored URI without properties,
  import warnings, export and round trip of every mechanism.
- `validate.test.ts`, `draft.test.ts`, `mechanism-change.test.ts`, `app.test.ts` (server
  refusal).
- Mechanisms that need infrastructure (LDAP, Kerberos KDC, AWS, OIDC provider, TLS server)
  are covered through the produced client options, not end to end.

## Alternatives considered

- Implementing the OIDC browser flow by hand: the plugin is what MongoDB's own tools use and
  handles PKCE, the redirect server and token refresh.
- Letting the SmartShell worker resolve ambient credentials: it would need the parent's
  environment and file access, and in server mode the server's identity in a process that runs
  user code.
- Device authorization flow for OIDC: not offered; the browser flow covers the desktop app.

## Changelog

- 2026-12-17 — first version: X.509, LDAP (PLAIN), Kerberos (GSSAPI), AWS IAM and OIDC
  (workload identities; browser sign-in in the desktop app) (@manuxio)
- 2026-12-17 — security: `authMechanism` and `authSource` no longer stay in a stored URI (they
  move to the auth settings, like `authMechanismProperties`); SmartShell's ambient identity
  check also reads the mechanism of the connection string (@manuxio)
- 2026-12-17 — the browser sign-in opens only `https` URLs, or `http` to this computer (security
  review) (@manuxio)
