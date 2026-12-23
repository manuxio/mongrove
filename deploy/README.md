# Deploying Mongrove in server mode

Mongrove can run as a web application: a Node server serves the interface to the browser
and makes every MongoDB connection itself. See `features/server-mode.md` for the design.

> **Sign-in:** use an OpenID Connect provider (`MONGROVE_AUTH=oidc`, see
> [Sign-in with OpenID Connect](#sign-in-with-openid-connect)) or local accounts with
> password and authenticator codes (`MONGROVE_AUTH=local`, see
> [Sign-in with local accounts](#sign-in-with-local-accounts), the default of the examples
> below) in production. The simulated sign-in (`MONGROVE_AUTH=mock`) lets anyone who can
> reach the server sign in as any user: development and demos only. The server refuses it
> unless the public URL is a loopback address (`localhost`, `127.0.0.1`, `[::1]`) or
> `MONGROVE_ALLOW_MOCK=true` is set.

## Configuration

| Variable | Meaning |
|---|---|
| `MONGROVE_SECRET_KEY` | **Required.** 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts connection passwords and uploaded files. Keep a backup: without it they cannot be read. |
| `MONGROVE_AUTH` | **Required.** `oidc` (an OpenID Connect provider, see below), `local` (local accounts with password and TOTP, see below) or `mock` (simulated sign-in, only on loopback: see `MONGROVE_ALLOW_MOCK`). |
| `MONGROVE_ALLOW_MOCK` | `true` lets `MONGROVE_AUTH=mock` start when `MONGROVE_PUBLIC_URL` or an alias of `MONGROVE_EXTRA_ORIGINS` is not a loopback address (demos on a trusted network only: anyone who reaches the server becomes any user, admins included). Default `false`: the server refuses to start. |
| `MONGROVE_PUBLIC_URL` | The URL users open, e.g. `https://mongrove.example.com` (default `http://localhost:<port>`). Used for Origin checks. |
| `MONGROVE_EXTRA_ORIGINS` | Other URLs where the same server is reached (comma-separated, no path), e.g. a second host name on the ingress: `https://mongrove.example.org`. They pass the Origin checks and the CSP; sign-in, OAuth issuer and MCP URLs still use `MONGROVE_PUBLIC_URL`. With `MONGROVE_COOKIE_SECURE=true`, every alias must be https. |
| `MONGROVE_PORT` | HTTP port (default `8080`). |
| `MONGROVE_DATA_DIR` | Data folder (default `/data`). Put it on a persistent volume. |
| `MONGROVE_MAX_IMPORT_BYTES` | Largest file accepted for an import upload, in bytes (default 1 GiB). Temporary import/export files live in `<data dir>/transfers/`. |
| `MONGROVE_MOCK_USERS` | JSON list of test users: `[{"sub":"alice","name":"Alice","email":"alice@example.com","groups":["dba"]}]`. `groups` (optional) simulates the provider's groups claim: any strings, such as group ids, GUIDs or LDAP DNs (`"CN=DBA,OU=Groups,DC=example,DC=com"`). A value that matches no group's id or provider names shows under **Administration › Groups › From sign-in**, where it can be linked to a group. |
| `MONGROVE_ADMINS` | Comma-separated `sub` values of the global admins (with OIDC, the provider's `sub` claim: often an opaque id, shown in **Administration › Access** after the first sign-in). |
| `MONGROVE_ADMIN_GROUPS` | Comma-separated Mongrove group ids (lowercase letters, digits, `-`, `_`, `.`). Members of these groups — from the sign-in claim (through the group's provider names, or a value equal to the id) or added in **Administration › Groups** — are global admins too. Empty by default. |
| `MONGROVE_COOKIE_SECURE` | `true` / `false` (default: `true` when the public URL is https). With `true` the session cookie is `__Host-mongrove_sid` (changing this setting signs everybody out once), and with `true` or an https public URL responses carry `Strict-Transport-Security` (one year, this host only). |
| `MONGROVE_TRUST_PROXY` | `true` behind an ingress or reverse proxy (reads `X-Forwarded-Proto` / `X-Forwarded-Host`, and `X-Forwarded-For` for the client address used by sign-in rate limiting). |
| `MONGROVE_TRUSTED_PROXIES` | With `MONGROVE_TRUST_PROXY=true`: which proxies in front of Mongrove are trusted to report the client address in `X-Forwarded-For`. A hop count (`1` to `10`, default `1`: only the proxy that connects to Mongrove), or a comma-separated list of addresses and CIDR ranges, e.g. `10.0.0.0/8,203.0.113.0/24` for an ingress behind a CDN. The client address is the right-most address that is not a trusted proxy; entries further left are written by the client and never used. With too few hops, every client looks like your proxy and shares one rate limit. |
| `MONGROVE_MCP` | `on` / `off`: initial state of the MCP server switch (default `off`). Once an admin changes it in **Administration › MCP**, the choice is kept in the data folder and wins. |
| `MONGROVE_STATE_MONGODB_URI` | Optional, a Secret: connection string of a MongoDB database shared by several replicas (see [Several replicas](#several-replicas)). Unset: the data folder (one replica). Or `MONGROVE_STATE_MONGODB_URI_FILE` with a file holding it. Never logged. |
| `MONGROVE_STATE_DATABASE` | Database of the shared state (default `mongrove_state`). |
| `MONGROVE_STATE_POLL_MS` | Without a replica set: how often each replica looks for changes made by the others, in ms (default `2000`). With a replica set, a change stream is used instead. |
| `MONGROVE_GRIDFS_MAX_UPLOAD_MB` | Largest file a user can upload to a GridFS bucket, in MB (default `1024`). Larger uploads are refused (`413`). Behind an ingress, raise its body size limit to match. |

The server refuses to start, listing every problem, when a value is missing or invalid.

Health probes: `GET /healthz` (process up) and `GET /readyz` (data folder writable, key
loaded and, with a shared state database, the database answering).

## Sign-in with OpenID Connect

With `MONGROVE_AUTH=oidc`, users sign in at your identity provider (Keycloak, Microsoft
Entra ID, Okta, Auth0, Google, …) with the authorization code flow and PKCE. Register
Mongrove at the provider as a web application:

- **Redirect URI:** `<MONGROVE_PUBLIC_URL>/auth/callback`, e.g.
  `https://mongrove.example.com/auth/callback`.
- **Post-logout redirect URI:** `<MONGROVE_PUBLIC_URL>/auth/signed-out` (for sign-out at
  the provider).
- **Client type:** confidential (with a secret) or public (PKCE only, no secret).

| Variable | Meaning |
|---|---|
| `MONGROVE_OIDC_ISSUER` | **Required.** The issuer URL; Mongrove reads `<issuer>/.well-known/openid-configuration`. Must be https; plain http only on `localhost`/`127.0.0.1`, or with `MONGROVE_OIDC_ALLOW_HTTP=true`. |
| `MONGROVE_OIDC_CLIENT_ID` | **Required.** The client id registered at the provider. |
| `MONGROVE_OIDC_CLIENT_SECRET` | The client secret (confidential clients). Put it in the Secret, not in the ConfigMap. |
| `MONGROVE_OIDC_CLIENT_SECRET_FILE` | Path of a file holding the client secret instead (e.g. a mounted Kubernetes Secret or a Docker secret). Not together with `MONGROVE_OIDC_CLIENT_SECRET`. |
| `MONGROVE_OIDC_TOKEN_AUTH_METHOD` | How Mongrove authenticates at the token endpoint: `auto` (default: `client_secret_basic` when the provider supports it, otherwise `client_secret_post`; `none` without a secret), `client_secret_basic`, `client_secret_post` or `none`. |
| `MONGROVE_OIDC_SCOPES` | Space- or comma-separated scopes (default `openid profile email`); must include `openid`. Add the scope your provider needs for the groups claim (e.g. `groups`). |
| `MONGROVE_OIDC_LOGOUT` | `provider` (default): sign-out also signs out at the provider when it has an `end_session_endpoint`; `local`: only Mongrove's session ends. |
| `MONGROVE_OIDC_CLOCK_TOLERANCE` | Accepted clock difference with the provider, in seconds, for the ID token's times (default `30`, at most `600`). |
| `MONGROVE_OIDC_ALLOW_HTTP` | `true` to accept a plain-http issuer that is not on loopback (trusted test networks only; default `false`). |
| `MONGROVE_OIDC_GROUPS_CLAIM` | The groups claim: an exact claim name first (`https://example.com/groups` works), then a dotted path (`realm_access.roles`). Default `groups`. |
| `MONGROVE_OIDC_GROUPS_SOURCE` | `id_token`, `userinfo` or `both` (default, merged). |
| `MONGROVE_OIDC_GROUPS_SEPARATOR` | For a claim that is one string: `auto` (default: commas, semicolons, whitespace) or a fixed separator. |
| `MONGROVE_OIDC_GROUPS_FIELD` | For a claim that is an array of objects: the property with the group name (default `name`). |
| `MONGROVE_OIDC_GROUPS_CASE` | `preserve` (default) or `lower`. |
| `MONGROVE_OIDC_GROUPS_PATTERN` | A regular expression with one capture group that extracts the name from each value; values that do not match are ignored. E.g. `^CN=([^,]+)` (LDAP DN) or `([^/]+)$` (Keycloak group path). |

The server checks these at start and refuses to start on any problem. It reads the
provider's discovery document in the background at start and again on the next sign-in if
the provider was unreachable.

The values of the groups claim appear in **Administration › Access** (last sign-in
details) and, until linked, in **Administration › Groups › From sign-in**: link them to
Mongrove groups there (see `features/server-mode.md`, "Groups from an OpenID Connect
provider").

| Provider | Typical settings |
|---|---|
| Keycloak | Issuer `https://<host>/realms/<realm>`. Groups: add a *Group Membership* mapper (claim `groups`, "Full group path" off, or keep it and set `MONGROVE_OIDC_GROUPS_PATTERN=([^/]+)$`), or use roles with `MONGROVE_OIDC_GROUPS_CLAIM=realm_access.roles`. |
| Microsoft Entra ID | Issuer `https://login.microsoftonline.com/<tenant id>/v2.0`. Roles (`MONGROVE_OIDC_GROUPS_CLAIM=roles`) or groups (object ids). Step by step: [entra-id.md](entra-id.md). |
| Okta | Issuer `https://<org>.okta.com/oauth2/default`. Add a groups claim to the authorization server and the `groups` scope to `MONGROVE_OIDC_SCOPES`. |
| Auth0 | Issuer `https://<tenant>.auth0.com/`. Groups through an Action that adds a namespaced claim, e.g. `MONGROVE_OIDC_GROUPS_CLAIM=https://example.com/groups`. |
| Google | Issuer `https://accounts.google.com`. No groups claim by default, and no provider sign-out (Mongrove signs out locally). |

Notes:

- **What Mongrove keeps.** Only the session (in memory) and, with it, the ID token, used
  as `id_token_hint` when signing out at the provider. Access and refresh tokens are not
  kept: Mongrove does not call other APIs for the user, and the session ends after 8 h
  idle or 24 h at most, then the user signs in again (silently, if the provider's session
  is still open).
- **Sign-out.** Mongrove's session ends first; with `MONGROVE_OIDC_LOGOUT=provider` the
  browser then goes to the provider's end-session endpoint and comes back to
  `/auth/signed-out`. Without a provider session end (or with `local`), opening Mongrove
  again may sign the user back in at once, as the provider still knows them.
- **MCP.** The MCP OAuth flow (see below) sends users through the same OpenID Connect
  sign-in before the consent page.

## Sign-in with local accounts

With `MONGROVE_AUTH=local`, Mongrove keeps its own accounts: each user signs in with a
username, a password and a 6-digit code from an authenticator app (TOTP, any app such as
Google Authenticator, Microsoft Authenticator, 1Password, Aegis…), or one of their ten
one-time recovery codes. No identity provider is needed. See `features/local-auth.md`.

| Variable | Meaning |
|---|---|
| `MONGROVE_LOCAL_ADMIN` | **Required with `local`.** Username of the first administrator, e.g. `admin` (lowercase letters, digits, `.`, `_`, `-`). Always a global admin; cannot be changed, disabled or removed from the interface. |
| `MONGROVE_LOCAL_ADMIN_RESET` | `true` resets the first administrator at start: their password, authenticator and recovery codes are deleted and the setup opens again. Other users are not affected. While `true`, **every** start resets again: set it back to `false` once the administrator has signed in. Default `false`. |

`MONGROVE_ADMINS` and `MONGROVE_ADMIN_GROUPS` keep working (usernames are the `sub`).
`MONGROVE_MOCK_USERS` and `MONGROVE_OIDC_*` are ignored.

1. **First start.** The server logs, at start and every 10 minutes until the setup is done:

   ```text
   [auth] first administrator "admin" is not set up: open https://mongrove.example.com/auth/login and use the setup code ABCD-EFGH-JKLM
   ```

   The code is new at every start and kept only in memory: only someone who can read the
   server log (`kubectl logs`, `docker logs`) can claim the administrator account. Five
   wrong codes replace it with a new one (logged again).
2. Open `/auth/login`: enter the setup code and choose the administrator's password (at
   least 12 characters), scan the QR code with an authenticator app, enter its code, and
   save the ten recovery codes. Nothing is saved before the last step.
3. **Other users.** In **Administration › Access › Add user**, enter the username (and
   optionally name and email): Mongrove shows a temporary password once, valid for 7 days.
   Hand it over; at the first sign-in the user chooses their own password and sets up an
   authenticator. In the users table, the row menu offers **Reset password**, **Reset
   authenticator** and **Disable / Enable**; each ends the user's open sessions.
4. **Own account.** The user menu has **Account security** (`/auth/account`): change the
   password, move to a new authenticator, generate new recovery codes.

Notes:

- **Data.** Accounts are stored in `<data dir>/local-users.json` (mode 0600): scrypt
  password hashes, SHA-256 hashes of recovery codes, and the authenticator secrets
  encrypted with `MONGROVE_SECRET_KEY`. Back up the data folder and the key together.
- **Lost administrator access.** Set `MONGROVE_LOCAL_ADMIN_RESET=true`, restart, set up
  the administrator again with the new setup code from the log, then set it back to
  `false` and restart.
- **Brute force.** Five wrong passwords lock an account's password step for 15 minutes,
  doubling up to 24 hours on repeated locks; while it is locked, only the right password
  together with a right authenticator or recovery code gets in, so nobody can lock a user
  out on purpose. Five wrong codes lock the codes the same way. At most 30 failed attempts
  per client address in 10 minutes. Behind an ingress set `MONGROVE_TRUST_PROXY=true`, so
  the client address comes from `X-Forwarded-For`, and `MONGROVE_TRUSTED_PROXIES` when
  there is more than one proxy (for example a CDN in front of the ingress).
- **MCP.** The MCP OAuth flow sends users through the same local sign-in before the
  consent page.

## Published image

Every push to `main` and every release publishes the image to the GitHub Container
Registry, for `linux/amd64` and `linux/arm64` (`.github/workflows/image.yml`):

| Tag | What it is |
|---|---|
| `0.4.0`, `0.4` | A release (`0.4` follows the latest patch release). Use a full version in production. |
| `latest` | The latest release (not pre-releases). |
| `sha-<commit>` | A build of that commit on `main`: a fixed image before the first release. |
| `edge` | The latest build of `main`: moves with every merge, for trying changes. |

```bash
docker pull ghcr.io/manuxio/mongrove:edge
docker run -p 127.0.0.1:8080:8080 -v mongrove-data:/data \
  --env-file deploy/mongrove.env ghcr.io/manuxio/mongrove:edge
```

Every published image carries signed build provenance: the commit and workflow run that
built it. Check it before deploying:

```bash
gh attestation verify oci://ghcr.io/manuxio/mongrove:edge --repo manuxio/mongrove
```

To build it yourself instead: `docker build -t mongrove .` from the repository root.

## Run from the sources

```bash
npm ci
npm run build:server          # out/server (Node bundle) + out/web (browser build)
# Simulated sign-in: accepted because the public URL defaults to http://localhost:8080.
MONGROVE_SECRET_KEY="$(openssl rand -base64 32)" MONGROVE_AUTH=mock \
MONGROVE_ADMINS=alice MONGROVE_DATA_DIR=./data npm run start:server
```

## docker-compose

`docker-compose.yml` starts Mongrove and two demo MongoDB servers, `mongo-ro` and
`mongo-rw`, seeded with sample data (`k8s/demo/seed.js`).

```bash
cp deploy/mongrove.env.example deploy/mongrove.env
# put a generated key in MONGROVE_SECRET_KEY (deploy/mongrove.env is git-ignored)
docker compose -f deploy/docker-compose.yml up --build
```

The port is published on this computer only (`127.0.0.1:8080`). To serve other machines,
put TLS in front (a reverse proxy), set `MONGROVE_PUBLIC_URL` to that URL and change the
binding in `docker-compose.yml`.

The example signs in with local accounts (`MONGROVE_AUTH=local`, administrator `admin`):

1. Read the setup code in the log:
   `docker compose -f deploy/docker-compose.yml logs mongrove | grep "setup code"`.
2. Open <http://localhost:8080/auth/login>, enter the code and set up the administrator
   (password and authenticator app, see [Sign-in with local accounts](#sign-in-with-local-accounts)).
3. In **Administration**, add the connections `mongo-ro:27017` and `mongo-rw:27017`.
4. In **Access › Add user**, create users and give them *Read* on `mongo-ro` or *Read &
   write* on `mongo-rw`; they see only their connections.

To try the simulated sign-in instead (anyone can sign in as anyone; accepted here because
the public URL is `http://localhost:8080`), switch the `MONGROVE_AUTH` lines in
`deploy/mongrove.env` as its comments explain. Its users are **alice** (admin), **bob**,
**carol** and **dave**; they carry a simulated groups claim: **bob** is in `devs`,
**carol** in `dba`, **dave** in no group. Groups seen at sign-in appear in
**Administration › Groups** as "From sign-in"; create one (for example `devs`) and give it
access in **Access** to reach every member at once.

## Kubernetes

Two ways: the kustomize manifests in `k8s/` (below), or the Helm chart (see [Helm](#helm)).

The manifests in `k8s/` are applied with kustomize:

- `k8s/base/`: Namespace `mongrove`, ConfigMap, PersistentVolumeClaim, Deployment (one
  replica, `Recreate` strategy, probes, non-root, read-only root filesystem with writable
  `/data` and `/tmp`), Service, Ingress and an egress NetworkPolicy (see
  [Network policies](#network-policies)). Sign-in with local accounts
  (`MONGROVE_AUTH=local`, first administrator `MONGROVE_LOCAL_ADMIN`).
- `k8s/demo/`: optional component with the two demo MongoDB StatefulSets (non-root,
  read-only root filesystem) and a NetworkPolicy that admits only Mongrove's pods.
- `k8s/with-demo/`: **demo** overlay: the base, the demo component and the simulated
  sign-in (`with-demo/mock-auth.yaml`, with `MONGROVE_ALLOW_MOCK=true`): anyone who reaches
  the Ingress can sign in as alice, an admin. Test clusters only.
- `k8s/replicas/`: overlay with 2 replicas and a shared state database (see
  [Several replicas](#several-replicas)).
- `k8s/secret.example.yaml`: the Secret with `MONGROVE_SECRET_KEY` (not applied by
  kustomize).

```bash
# 1. The secret (once)
kubectl create namespace mongrove
kubectl -n mongrove create secret generic mongrove-secret \
  --from-literal=MONGROVE_SECRET_KEY="$(openssl rand -base64 32)"

# 2. Set the image version (k8s/base/kustomization.yaml: a fixed tag of
#    ghcr.io/manuxio/mongrove such as 0.4.0 or sha-<commit>, never "latest" or "edge"), the host (k8s/base/ingress.yaml), MONGROVE_PUBLIC_URL and
#    MONGROVE_LOCAL_ADMIN (k8s/base/configmap.yaml), and narrow the egress NetworkPolicy
#    (k8s/base/networkpolicy.yaml).

# 3. Apply
kubectl apply -k deploy/k8s              # Mongrove only
kubectl apply -k deploy/k8s/with-demo    # demo: plus mongo-ro, mongo-rw and mock sign-in

# 4. Set up the administrator with the setup code from the log (local accounts)
kubectl -n mongrove logs deploy/mongrove | grep "setup code"
```

With the demo component, the connections are `mongo-ro.mongrove.svc:27017` and
`mongo-rw.mongrove.svc:27017`.

### Network policies

They take effect where the cluster's network plugin enforces NetworkPolicies (Calico,
Cilium, the k3s default, …); elsewhere they are ignored.

- **Mongrove's egress** (`k8s/base/networkpolicy.yaml`, `mongrove-egress`). Mongrove
  connects to the MongoDB servers, SSH hosts and identity provider its admins configure,
  and **SmartShell workers run in the same pod and share its network**: whatever Mongrove
  can reach, code run by a user granted SmartShell can reach too. The default allows DNS,
  the cluster's pods and any address except the link-local ranges (`169.254.0.0/16`,
  `fe80::/10`), where cloud metadata services give out the node's credentials. **Narrow
  it** for production: replace the `ipBlock` and `namespaceSelector` rules with the CIDRs
  and ports of your MongoDB servers, SSH hosts, OpenID Connect provider and state
  database.
- **Demo databases** (`k8s/demo/networkpolicy.yaml`): only Mongrove's pods reach
  `mongo-ro` and `mongo-rw` (they have no password).
- **State database** of the `k8s/replicas/` overlay: only Mongrove's pods reach it.

### Notes

- **Image.** The `Dockerfile` pins its Node base image by digest (Dependabot proposes the
  new digest every week) and installs the pending Debian security updates when it builds:
  redeploy regularly with a newer published tag (or rebuild yours under a new version tag).
- **One replica with the base.** Sessions live in memory and the state in the data
  folder. For more replicas use the `k8s/replicas/` overlay (next section).
- **WebSockets.** The interface uses one long-lived WebSocket (`/api/ws`): the Ingress must
  allow upgrades and long read timeouts (the example sets them for ingress-nginx).
- **Least privilege.** Access is decided by Mongrove; the MongoDB user of each connection
  should still have only the privileges its users need.
- **SmartShell connections.** A user granted SmartShell runs code on the server, and only
  the MongoDB user of the connection string limits them with certainty: Mongrove's access
  levels and locks are not a guarantee. For connections reachable from SmartShell, use a
  MongoDB user with only the privileges needed (for example only the `read` role for a
  production database that must stay read-only). See `features/smartshell.md`, rule 6.
  Nobody has SmartShell by default: an admin grants it to users or groups in
  Administration (Access → Users, or Groups), and global admins always have it.

### Several replicas

With a shared state database (`MONGROVE_STATE_MONGODB_URI`), any number of replicas can
run behind one Ingress (`features/server-replicas.md`):

- **State.** Sessions, local accounts and the setup code, sign-in rate limits, users,
  groups and assignments, connections (secrets stay encrypted with `MONGROVE_SECRET_KEY`,
  which must be the same on every replica), MCP credentials, per-user settings, history,
  saved queries and uploaded TLS / SSH files live in the database. On first start with an
  empty database, the data folder (if any) is copied into it once; the files are left
  unchanged.
- **Changes** made on one replica reach the others through a change stream (replica set or
  sharded cluster: immediately) or by polling every `MONGROVE_STATE_POLL_MS` (standalone
  server). Use a replica set in production.
- **Sticky sessions are required.** The WebSocket of a tab, its open MongoDB connections,
  running queries, SmartShell sessions, import / export transfers (files under `/data`) and
  GridFS links live in the replica the browser talks to. Configure cookie affinity:
  - ingress-nginx, on the Ingress:
    ```yaml
    nginx.ingress.kubernetes.io/affinity: cookie
    nginx.ingress.kubernetes.io/affinity-mode: persistent
    nginx.ingress.kubernetes.io/session-cookie-name: mongrove_route
    nginx.ingress.kubernetes.io/session-cookie-path: /
    nginx.ingress.kubernetes.io/session-cookie-samesite: Lax
    nginx.ingress.kubernetes.io/session-cookie-secure: 'true'
    nginx.ingress.kubernetes.io/session-cookie-change-on-failure: 'true'
    ```
  - Traefik (the k3s default), on the **Service**:
    ```yaml
    traefik.ingress.kubernetes.io/service.sticky.cookie: 'true'
    traefik.ingress.kubernetes.io/service.sticky.cookie.name: mongrove_route
    traefik.ingress.kubernetes.io/service.sticky.cookie.secure: 'true'
    traefik.ingress.kubernetes.io/service.sticky.cookie.httponly: 'true'
    traefik.ingress.kubernetes.io/service.sticky.cookie.samesite: lax
    ```
    (With Traefik's `IngressRoute` CRD: `sticky.cookie` on the route's service.) Set the
    `secure` flags to `false` only when testing over plain http.
- **Failover.** When a replica goes away, its browsers reconnect to another one: the
  session stays valid, the tab reloads its state and the connections it had open are opened
  again. Queries in progress, SmartShell sessions and transfers of the lost replica fail and
  must be started again.
- **MCP** clients need no affinity (the endpoint is stateless, credentials are shared).
  Write confirmations reach the user's most recent browser tab on any replica, through the
  state database (`features/server-replicas.md`, "MCP write confirmations"); the activity
  log is per replica.
- **Data folder.** Each replica still needs a writable `/data` for transfers in progress
  and the MCP activity log; an `emptyDir` is enough.

The `k8s/replicas/` overlay sets this up: 2 replicas with rolling updates and preferred
anti-affinity, a PodDisruptionBudget (`minAvailable: 1`), `/data` as an `emptyDir`,
readiness checking the state database, the affinity annotations above, and an **example**
state database (one MongoDB 8 pod, pinned by version and digest, with a password read from
a mounted file, reachable only from Mongrove's pods; not highly available: use a managed or
operator-run replica set in production).

```bash
kubectl create namespace mongrove
PASSWORD="$(openssl rand -hex 24)"
kubectl -n mongrove create secret generic mongrove-state-secret \
  --from-literal=MONGO_INITDB_ROOT_USERNAME=mongrove \
  --from-literal=MONGO_INITDB_ROOT_PASSWORD="$PASSWORD"
kubectl -n mongrove create secret generic mongrove-secret \
  --from-literal=MONGROVE_SECRET_KEY="$(openssl rand -base64 32)" \
  --from-literal=MONGROVE_STATE_MONGODB_URI="mongodb://mongrove:$PASSWORD@mongrove-state-0.mongrove-state.mongrove.svc.cluster.local:27017/?authSource=admin"
kubectl apply -k deploy/k8s/replicas
```

## Helm

The chart in `helm/mongrove/` installs the same pods as `k8s/base/` (or, with
`replicaCount` above 1, as `k8s/replicas/`), for production: no demo databases, no simulated
sign-in. It exposes Mongrove through an Ingress, a Gateway API `HTTPRoute` or an OpenShift
`Route` (one or more), and can create the Secret itself. It is published to GHCR as an OCI
artifact (`features/helm-chart.md`):

| Version | What it deploys |
|---|---|
| `0.4.0` | Release chart: image `0.4.0`. Use it in production. |
| `0.4.0-main.<n>` | Pre-release from `main`: image `sha-<commit>`. Install it with `--devel` (newest) or `--version`. |

```bash
# 1. Install: the chart creates the Secret with a random MONGROVE_SECRET_KEY
helm install mongrove oci://ghcr.io/manuxio/charts/mongrove --version 0.4.0 \
  -n mongrove --create-namespace \
  --set config.publicUrl=https://mongrove.example.com \
  --set ingress.host=mongrove.example.com \
  --set config.localAdmin=admin \
  --set secret.create=true

# 2. Back up the key: without it, stored passwords and uploaded files cannot be read
kubectl -n mongrove get secret mongrove-key -o jsonpath='{.data.MONGROVE_SECRET_KEY}' | base64 -d

# 3. Set up the administrator with the setup code from the log (Helm prints this too)
kubectl -n mongrove logs deploy/mongrove | grep "setup code"
```

**The Secret.** Two ways:

- `secret.create: true`: the chart creates two Secrets, both kept on uninstall:
  - `<release>-key`, with only `MONGROVE_SECRET_KEY`. It is created once, with a random key,
    and **never changed afterwards**, whatever changes in the values. A key that already
    exists is copied into it: the one of `<release>-secret` (chart 0.1.1 and earlier) or of
    `existingSecret`. Set `secret.secretKey` only to restore a key from a backup: it replaces
    the one in the cluster (Helm 4 refuses a different key unless you add
    `--force-conflicts`).
  - `<release>-secret`, with `secret.oidcClientSecret`, `secret.stateMongodbUri` and
    `secret.extra`, updated from the values at every upgrade (a secret removed from the values
    is removed from it). Values passed this way are stored in the release history.

  The key is created by a Job that runs before each install and upgrade (`PreSync` in Argo CD),
  because Argo CD and `helm template` render the chart without reading the cluster. The Job
  needs permission to create a ServiceAccount, a Role and a RoleBinding, deleted when it
  ends, and access to the Kubernetes API. Where that is not allowed, set `secret.keyJob:
  false` with `helm install` / `helm upgrade` only, or use `existingSecret`.

  Moving from your own Secret to `secret.create`: leave `existingSecret` set to its name for
  the first upgrade, so its key is copied, and put the other secrets in the values. If it is
  already called `<release>-secret`, let Helm take it over first:
  ```bash
  kubectl -n mongrove label secret mongrove-secret app.kubernetes.io/managed-by=Helm
  kubectl -n mongrove annotate secret mongrove-secret \
    meta.helm.sh/release-name=mongrove meta.helm.sh/release-namespace=mongrove
  ```
- `existingSecret` (default `mongrove-secret`, with `secret.create: false`): a Secret you
  create and manage yourself (kubectl, External Secrets, Sealed Secrets, Vault); Helm never
  touches it:
  ```bash
  kubectl create namespace mongrove
  kubectl -n mongrove create secret generic mongrove-secret \
    --from-literal=MONGROVE_SECRET_KEY="$(openssl rand -base64 32)"
  ```

**Gateway API or OpenShift instead of the Ingress:**

```yaml
ingress:
  enabled: false
httpRoute:                 # gateway.networking.k8s.io/v1, attached to an existing Gateway
  enabled: true
  parentRefs:
    - { name: public, namespace: gateway-system }
  hostnames: [mongrove.example.com]
  timeouts: { request: 0s }   # the WebSocket is long-lived (where supported)
route:                     # OpenShift / OKD, edge TLS at the router
  enabled: true
  host: mongrove.example.com
podSecurity:
  fixedIds: false          # OpenShift restricted-v2: ids from the namespace's range
```

With several replicas, the OpenShift router keeps each browser on one pod with its cookie
(named `mongrove_route`). With Gateway API, set `httpRoute.sessionPersistence: true` if your
implementation supports it (experimental channel), or configure stickiness in the
implementation.

Every setting, with comments: `helm show values oci://ghcr.io/manuxio/charts/mongrove`.
Keep yours in a file and pass it with `-f`:

```yaml
# my-values.yaml
config:
  publicUrl: https://mongrove.example.com
  auth: oidc
  oidc:
    issuer: https://login.example.com/realms/main
    clientId: mongrove
  adminGroups: dba
  env:
    MONGROVE_OIDC_GROUPS_CLAIM: groups
ingress:
  host: mongrove.example.com
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
networkPolicy:
  egress:            # your MongoDB servers, SSH hosts and identity provider
    - to:
        - ipBlock: { cidr: 10.20.0.0/16 }
      ports:
        - { protocol: TCP, port: 27017 }
    - ports:
        - { protocol: TCP, port: 443 }
```

With OIDC, put `MONGROVE_OIDC_CLIENT_SECRET` in the Secret (or `secret.oidcClientSecret`);
for Microsoft Entra ID follow [entra-id.md](entra-id.md). Upgrade, roll back and remove:

```bash
helm upgrade mongrove oci://ghcr.io/manuxio/charts/mongrove --version 0.5.0 -n mongrove -f my-values.yaml
helm rollback mongrove -n mongrove
helm uninstall mongrove -n mongrove     # keeps the data volume (persistence.keep) and the Secret
```

- **Several replicas.** `replicaCount: 3` and `state.enabled: true`, with
  `MONGROVE_STATE_MONGODB_URI` in the Secret (or `secret.stateMongodbUri`) pointing at a
  replica set (the chart does not
  install the state database). The chart then sets the per-pod `/data`, rolling updates,
  anti-affinity, a PodDisruptionBudget and the sticky-session annotations for ingress-nginx
  and Traefik ([Several replicas](#several-replicas)).
- **Refused values.** The chart stops before applying anything when the public URL or the
  host is missing, when several replicas lack the state database, with the image tags
  `latest` or `edge`, when a secret is passed in `config.env`, and when an `HTTPRoute` has no
  Gateway or a route no host.
- **From kustomize to Helm.** Keep the volume and the key: remove the kustomize resources
  except the claim and the Secret, then install with the same Secret and
  `persistence.existingClaim: mongrove-data`:
  ```bash
  kubectl -n mongrove delete deployment,service,ingress,configmap,networkpolicy \
    -l app.kubernetes.io/part-of=mongrove
  ```
- **Provenance.** Every published chart carries signed build provenance:
  `gh attestation verify oci://ghcr.io/manuxio/charts/mongrove:0.4.0 --repo manuxio/mongrove`.

## MCP server

Mongrove can act as an [MCP](https://modelcontextprotocol.io) server, so AI assistants such
as Claude Code and Claude Desktop can query the connections users already have, with the
same access as in the browser (see `features/mcp-server.md`, "Server mode").

1. Turn it on: `MONGROVE_MCP=on`, or **Administration › MCP** (the switch is persisted).
2. Expose connections: in **Administration › MCP**, set each connection to *Read* or *Read
   and write* and choose its databases. Every connection is hidden by default.
3. Each user finds the endpoint (`<MONGROVE_PUBLIC_URL>/mcp`) and ready-to-copy
   configurations in **user menu › MCP**.

Writes (insert, update, delete, create index) are confirmed by the user in their open
Mongrove tab within 60 seconds; without an open tab they are denied.

### With a personal access token

Create a token in **user menu › MCP › Personal tokens** (shown once, `mgv_pat_…`). Tokens
work over plain HTTP too, so use them on trusted networks without TLS.

Claude Code:

```bash
claude mcp add --transport http mongrove https://mongrove.example.com/mcp \
  --header "Authorization: Bearer mgv_pat_…"
```

Claude Desktop (`claude_desktop_config.json`, through the `mcp-remote` bridge):

```json
{
  "mcpServers": {
    "mongrove": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mongrove.example.com/mcp",
        "--header",
        "Authorization:${MONGROVE_TOKEN}"
      ],
      "env": { "MONGROVE_TOKEN": "Bearer mgv_pat_…" }
    }
  }
}
```

Other clients (generic JSON):

```json
{
  "mcpServers": {
    "mongrove": {
      "type": "http",
      "url": "https://mongrove.example.com/mcp",
      "headers": { "Authorization": "Bearer mgv_pat_…" }
    }
  }
}
```

### With OAuth

Clients that support MCP authorization discover Mongrove's built-in authorization server
from `/.well-known/oauth-protected-resource/mcp`, register themselves and open the browser
for sign-in (simulated, or at your OpenID Connect provider) and consent. No token to copy:

```bash
claude mcp add --transport http mongrove https://mongrove.example.com/mcp
# then, in Claude Code: /mcp → mongrove → Authenticate
```

In Claude Desktop, add the URL as a custom connector. OAuth clients require HTTPS, except on
`localhost`: put TLS on the Ingress. The server logs a warning when MCP is on and
`MONGROVE_PUBLIC_URL` is not https. Users see their connected clients, and can revoke them,
in **user menu › MCP**; admins see every token and client, and the activity log, in
**Administration › MCP**.
