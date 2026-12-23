---
title: Helm chart for production clusters
slug: helm-chart
status: implemented
area: other
authors: ["@manuxio"]
created: 2026-12-21
since:
issue:
pr:
superseded_by:
---

# Helm chart for production clusters

## Summary

A Helm chart that installs Mongrove in server mode on a Kubernetes cluster, published to the
GitHub Container Registry as `oci://ghcr.io/manuxio/charts/mongrove`. It sits next to the
kustomize manifests (`deploy/k8s/`), which stay as they are.

## Problem

Until now, installing Mongrove on Kubernetes meant cloning the repository and editing the
kustomize files (image tag, host, ConfigMap) by hand. Teams that manage their clusters with
Helm (or with tools built on it, such as Argo CD and Flux) had nothing to install, upgrade or
roll back.

## User experience

The person installing Mongrove:

1. either lets the chart create the Secret (`secret.create`), or creates the namespace and
   the Secret with `MONGROVE_SECRET_KEY` (and, when needed, the OIDC client secret and the
   state database URI) beforehand;
2. runs `helm install mongrove oci://ghcr.io/manuxio/charts/mongrove --version <version>`
   with the public URL and host, either as `--set` flags or in a values file;
3. reads the notes printed by Helm: the URL to open and, with local accounts, the command
   that shows the administrator's setup code (with OIDC, the redirect URIs to register).

`helm upgrade` moves to a new version, `helm rollback` goes back, `helm uninstall` removes
the release and keeps the data volume. `helm show values` lists every setting with comments.
`deploy/README.md`, section "Helm", is the guide.

## Behaviour details

- **Production only.** The chart installs no demo database and offers no simulated sign-in:
  `config.auth` accepts `local` or `oidc` only, and `MONGROVE_AUTH`, `MONGROVE_ALLOW_MOCK` and
  `MONGROVE_MOCK_USERS` cannot be set through `config.env`. For a demo, use
  `deploy/k8s/with-demo` or docker-compose.
- **The Secret**, read by the pods through `envFrom`, comes from one of two places:
  - `existingSecret` (default `mongrove-secret`, with `secret.create: false`): created and
    managed outside Helm, so the key never appears in values or in the release history, and
    an uninstall cannot delete it;
  - `secret.create: true`: the chart creates two Secrets, both with
    `helm.sh/resource-policy: keep`:
    - `<fullname>-key`, with only `MONGROVE_SECRET_KEY`: created once and never changed. A
      hook Job (`pre-install`, `pre-upgrade`; `PreSync` in Argo CD) creates it if it does not
      exist, copying the key of `<fullname>-secret` (earlier chart versions) or of
      `existingSecret`, unless it belongs to another release, and otherwise generating 32
      random bytes. Its Role can read those Secrets and create new ones, not change or delete.
      `secret.secretKey` sets the key explicitly, without the Job. `secret.keyJob: false`
      looks for the key while rendering instead (Helm only, not Argo CD);
    - `<fullname>-secret`, with `MONGROVE_OIDC_CLIENT_SECRET`, `MONGROVE_STATE_MONGODB_URI`
      and `secret.extra`, always as in the values. A change to them restarts the pods
      (checksum of the values, never of a generated key).
  Secret variable names (`MONGROVE_SECRET_KEY`, `MONGROVE_OIDC_CLIENT_SECRET`,
  `MONGROVE_STATE_MONGODB_URI`) are refused in `config.env`.
- **Refused values**, before anything is applied: an empty `config.publicUrl`, an empty
  `ingress.host` with the Ingress on, `replicaCount` above 1 without `state.enabled`,
  `config.auth=oidc` without issuer and client id, the image tags `latest` and `edge`, no
  `existingSecret` without `secret.create`, `state.enabled` with `secret.create` but no
  `secret.stateMongodbUri`, an HTTPRoute without `parentRefs` or host, a Route without host,
  and a Route TLS termination other than `edge`.
- **Image.** Default: `ghcr.io/manuxio/mongrove` at the chart's `appVersion` (chart 0.4.0
  deploys image 0.4.0). `image.tag` or `image.digest` override it.
- **One replica** (default): a PersistentVolumeClaim for `/data` (or `persistence.existingClaim`),
  `Recreate` strategy. The claim has `helm.sh/resource-policy: keep` unless `persistence.keep`
  is false.
- **Several replicas** (`replicaCount > 1`, `state.enabled: true`): the state lives in the
  database of `MONGROVE_STATE_MONGODB_URI` (`features/server-replicas.md`), `/data` becomes a
  per-pod `emptyDir`, rolling updates with no unavailable pod, preferred anti-affinity across
  nodes, a PodDisruptionBudget, and the sticky-session cookie annotations for ingress-nginx
  (on the Ingress) and Traefik (on the Service). The state database itself is not part of the
  chart: use a managed or operator-run replica set.
- **Pods** are hardened as in the kustomize base: non-root uid 1000, read-only root
  filesystem, no capabilities, `RuntimeDefault` seccomp, no service account token, startup /
  liveness / readiness probes on `/healthz` and `/readyz`. A configuration change restarts
  them (checksum annotation).
- **Network policy** (on by default): egress allows DNS plus either `networkPolicy.egress`
  (the destinations given) or, when empty, the cluster's pods and any address except the
  link-local ranges. The notes remind the installer to narrow it.
- **Exposure**: any combination of
  - an **Ingress** (on by default), with TLS (`ingress.tls.secretName`) and the long
    WebSocket timeouts for ingress-nginx; `ingress.className` and annotations configurable;
  - a Gateway API **HTTPRoute** (`httpRoute.enabled`, `gateway.networking.k8s.io/v1`)
    attached to the Gateways in `httpRoute.parentRefs` (required), for `httpRoute.hostnames`
    (default `ingress.host`), with optional `timeouts` and, with several replicas,
    cookie `sessionPersistence` (experimental channel, opt-in);
  - an OpenShift **Route** (`route.enabled`, `route.openshift.io/v1`) for `route.host`
    (default `ingress.host`), edge TLS with redirect from http, a 3600 s router timeout for
    the WebSocket and, with several replicas, the router cookie named `mongrove_route`.
- **Pod ids**: uid / gid / fsGroup 1000 by default; `podSecurity.fixedIds: false` leaves them
  to the platform (OpenShift's restricted-v2 security context constraint).
- **Names**: resources are named after the release (`mongrove` for a release called
  `mongrove`, otherwise `<release>-mongrove`).

## Translations

None: the chart has no interface text. Its notes and error messages are for operators and in
English, like the rest of `deploy/`.

## Safety

- No demo data, no simulated sign-in.
- Secrets reach values only with `secret.create` and explicit values; the generated key never
  does (it lives only in the cluster's Secret).
- Uninstalling keeps the data volume by default, and the Secret always (created by the chart
  with the keep policy, or not managed by Helm at all).
- The egress policy defaults to "anything but cloud metadata": the notes and the README ask
  to narrow it, because SmartShell code shares the pod's network.

## Data and compatibility

- Kubernetes 1.25 or later (`policy/v1`, `networking.k8s.io/v1`).
- The environment variables are the ones of `deploy/README.md`, "Configuration": a
  deployment moved from the kustomize base to the chart keeps its data if it reuses the
  claim (`persistence.existingClaim: mongrove-data`) and the same `MONGROVE_SECRET_KEY`.

## Implementation notes

- `deploy/helm/mongrove/`: `Chart.yaml`, `values.yaml` (commented), `values.schema.json`,
  templates (ConfigMap, PVC, Deployment, Service, Ingress, NetworkPolicy, PDB, notes) and
  `ci/*.yaml`, the values files used by CI.
- `.github/workflows/chart.yml`: on changes to the chart, `helm lint --strict` and
  `helm template` with every `ci/` values file, kubeconform against the Kubernetes 1.30
  schemas (HTTPRoute against the Gateway API CRD schema; the OpenShift Route, which has no
  public schema, is only rendered), and a check that the refused values above are refused.
- `.github/workflows/image.yml`, job `chart`: after the image is published, packages the
  chart and pushes it with `helm push` to `oci://ghcr.io/manuxio/charts`, with signed build
  provenance. A tag `v0.4.0` publishes chart 0.4.0 (image 0.4.0); a push to `main` publishes
  the pre-release `<package.json version>-main.<run number>` deploying image `sha-<commit>`.

## Tests

CI only (no application code changes): lint, render, schema validation and refused values in
`chart.yml`. Checked by hand on a local cluster: install, pod ready, setup code in the log,
uninstall keeping the claim; with `secret.create`, the generated key unchanged after an
upgrade, an uninstall and a new install, and the pod running with `podSecurity.fixedIds:
false`. The OpenShift Route and the HTTPRoute were not tried on a live OpenShift cluster or
Gateway.

## Alternatives considered

- **A Helm repository on GitHub Pages** (`index.yaml`): needs a `gh-pages` branch and a
  separate release flow; OCI on GHCR uses the registry that already holds the image.
- **Generating the chart from the kustomize manifests**: keeps one source, but templated
  values (sticky sessions only with several replicas, refused combinations) do not map well.
- **Demo databases behind `demo.enabled`**: left out to keep the chart for production; the
  kustomize `with-demo` overlay covers demos.
- **The key generated in the template** (the first `secret.create`): renderers without cluster
  access (Argo CD) generated a new key, and a new ReplicaSet, at every sync, and stored
  passwords could no longer be read.
- **The key generated by the server in its data folder**: it would sit next to the data it
  protects, and several replicas share no folder.
- **Only `existingSecret`** (the first version): keeps every secret out of Helm, but adds a
  manual step; `secret.create` now offers both, with the generated key never in values.

## Changelog

- 2026-12-21 — first version: chart for one or several replicas, OCI publishing on GHCR from
  `main` and release tags, CI checks (@manuxio)
- 2026-12-21 — Gateway API HTTPRoute and OpenShift Route next to the Ingress, Secret created
  by the chart (`secret.create`, key generated once and kept), `podSecurity.fixedIds`, Entra
  ID guide (`deploy/entra-id.md`) (@manuxio)
- 2026-12-23 — `revisionHistoryLimit` (default 2, it was Kubernetes' 10): upgrades no longer
  leave up to ten old ReplicaSets behind (@manuxio)
- 2026-12-23 — with `secret.create`, the key has a Secret of its own (`<release>-key`), created
  once by a Job and never changed, also with Argo CD; the other secrets can change without
  touching it (@manuxio)
