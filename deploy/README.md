# Deploying Mongrove in server mode

Mongrove can run as a web application: a Node server serves the interface to the browser
and makes every MongoDB connection itself. See `features/server-mode.md` for the design.

> **Sign-in is simulated for now** (`MONGROVE_AUTH=mock`): anyone who can reach the server
> can sign in as any user. Use it for development and demos only, on a trusted network.

## Configuration

| Variable | Meaning |
|---|---|
| `MONGROVE_SECRET_KEY` | **Required.** 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts connection passwords and uploaded files. Keep a backup: without it they cannot be read. |
| `MONGROVE_AUTH` | **Required.** `mock` (the only provider for now). |
| `MONGROVE_PUBLIC_URL` | The URL users open, e.g. `https://mongrove.example.com` (default `http://localhost:<port>`). Used for Origin checks. |
| `MONGROVE_PORT` | HTTP port (default `8080`). |
| `MONGROVE_DATA_DIR` | Data folder (default `/data`). Put it on a persistent volume. |
| `MONGROVE_MOCK_USERS` | JSON list of test users: `[{"sub":"alice","name":"Alice","email":"alice@example.com","groups":["dba"]}]`. `groups` (optional) simulates the provider's groups claim: any strings, such as group ids, GUIDs or LDAP DNs (`"CN=DBA,OU=Groups,DC=example,DC=com"`). A value that matches no group's id or provider names shows under **Administration › Groups › From sign-in**, where it can be linked to a group. |
| `MONGROVE_ADMINS` | Comma-separated `sub` values of the global admins. |
| `MONGROVE_ADMIN_GROUPS` | Comma-separated Mongrove group ids (lowercase letters, digits, `-`, `_`, `.`). Members of these groups — from the sign-in claim (through the group's provider names, or a value equal to the id) or added in **Administration › Groups** — are global admins too. Empty by default. |
| `MONGROVE_COOKIE_SECURE` | `true` / `false` (default: `true` when the public URL is https). |
| `MONGROVE_TRUST_PROXY` | `true` behind an ingress or reverse proxy (reads `X-Forwarded-Proto` / `X-Forwarded-Host`). |

The server refuses to start, listing every problem, when a value is missing or invalid.

Health probes: `GET /healthz` (process up) and `GET /readyz` (data folder writable, key
loaded).

## Run from the sources

```bash
npm ci
npm run build:server          # out/server (Node bundle) + out/web (browser build)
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

Then open <http://localhost:8080>:

1. Sign in as **alice** (admin) and open **Administration**.
2. Add the connections `mongo-ro:27017` and `mongo-rw:27017`.
3. In **Access**, give **bob** *Read* on `mongo-ro` and **carol** *Read & write* on
   `mongo-rw`.
4. Sign in as bob or carol (in a private window) to see only their connections.

The demo users also carry a simulated groups claim: **bob** is in `devs`, **carol** in
`dba`, **dave** in no group. Groups seen at sign-in appear in **Administration › Groups**
as "From sign-in"; create one (for example `devs`) and give it access in **Access** to
reach every member at once. Add dave to a group there to give him its access too.

## Kubernetes

The manifests in `k8s/` are applied with kustomize:

- `k8s/base/`: Namespace `mongrove`, ConfigMap, PersistentVolumeClaim, Deployment (one
  replica, `Recreate` strategy, probes, non-root, read-only root filesystem with writable
  `/data` and `/tmp`), Service and Ingress.
- `k8s/demo/`: optional component with the two demo MongoDB StatefulSets.
- `k8s/secret.example.yaml`: the Secret with `MONGROVE_SECRET_KEY` (not applied by
  kustomize).

```bash
# 1. The secret (once)
kubectl create namespace mongrove
kubectl -n mongrove create secret generic mongrove-secret \
  --from-literal=MONGROVE_SECRET_KEY="$(openssl rand -base64 32)"

# 2. Edit the image (k8s/base/kustomization.yaml), the host (k8s/base/ingress.yaml) and
#    MONGROVE_PUBLIC_URL, admins and users (k8s/base/configmap.yaml).

# 3. Apply
kubectl apply -k deploy/k8s              # Mongrove only
kubectl apply -k deploy/k8s/with-demo    # plus mongo-ro and mongo-rw
```

With the demo component, the connections are `mongo-ro.mongrove.svc:27017` and
`mongo-rw.mongrove.svc:27017`.

### Notes

- **One replica only.** Sessions, cursors and running operations live in memory; scaling
  out needs an external session store (an open question in the feature file).
- **WebSockets.** The interface uses one long-lived WebSocket (`/api/ws`): the Ingress must
  allow upgrades and long read timeouts (the example sets them for ingress-nginx).
- **Least privilege.** Access is decided by Mongrove; the MongoDB user of each connection
  should still have only the privileges its users need.
