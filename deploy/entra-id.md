# Sign-in with Microsoft Entra ID

This guide connects Mongrove in server mode to Microsoft Entra ID (formerly Azure AD) with
OpenID Connect: users sign in with their work account, and Entra app roles or groups decide
who is an administrator and which Mongrove groups they belong to. The general reference is
[Sign-in with OpenID Connect](README.md#sign-in-with-openid-connect).

What you need:

- Mongrove's public URL, e.g. `https://mongrove.example.com` (`config.publicUrl` in Helm,
  `MONGROVE_PUBLIC_URL` elsewhere). The examples below use it: replace it everywhere.
- The **Directory (tenant) ID** of your tenant (Entra admin center › Overview), a GUID such
  as `11111111-2222-3333-4444-555555555555`.
- An account that can create app registrations, and assign users to enterprise
  applications.

## 1. Register the application

In the [Entra admin center](https://entra.microsoft.com): **Identity › Applications › App
registrations › New registration**.

- **Name:** `Mongrove`.
- **Supported account types:** *Accounts in this organizational directory only* (single
  tenant).
- **Redirect URI:** platform **Web**, `https://mongrove.example.com/auth/callback`.

Register, then copy the **Application (client) ID** from the Overview page.

Open **Authentication** and, under the Web platform, **add a second redirect URI**:
`https://mongrove.example.com/auth/signed-out`. Entra accepts a post-logout redirect only if
it is registered here. Leave *Access tokens* and *ID tokens* (implicit and hybrid flows)
unchecked: Mongrove uses the authorization code flow with PKCE. The *Front-channel logout
URL* is not used.

## 2. Create the client secret

**Certificates & secrets › Client secrets › New client secret**: a description and an
expiry (at most 24 months). Copy the **Value** right away, as Entra shows it only once. Do not
copy the *Secret ID*. Put a reminder in your calendar before the expiry (see
[Rotating the client secret](#rotating-the-client-secret)).

## 3. Add the email claim

**Token configuration › Add optional claim › ID › `email`**. If asked, also allow the
Microsoft Graph `email` permission. Without this claim Mongrove reads the email from the
UserInfo endpoint, which costs one more request per sign-in. Users without a mailbox have no
email: Mongrove then shows their name or `preferred_username`.

## 4. Decide who is who: app roles or groups

Pick **one** of the two ways. App roles are the recommended one.

### A. App roles (recommended)

App roles have readable values, never hit the 200-groups limit, and appear only for users
assigned to Mongrove.

1. **App roles › Create app role**, once per role:

   | Display name | Allowed member types | Value |
   |---|---|---|
   | Mongrove administrator | Users/Groups | `mongrove-admin` |
   | Mongrove DBA | Users/Groups | `dba` |
   | Mongrove developer | Users/Groups | `devs` |

   Use **lowercase** values made of letters, digits, `.`, `_` and `-`: Mongrove group ids
   have this form, so a value can be used directly as a group id and in
   `MONGROVE_ADMIN_GROUPS`.
2. **Enterprise applications › Mongrove › Properties**: set **Assignment required** to
   *Yes*, so only assigned users can sign in.
3. **Enterprise applications › Mongrove › Users and groups › Add user/group**: pick users,
   or groups, and a role. Assigning groups needs Entra ID P1 or P2. On the free tier,
   assign users one by one.

Mongrove settings: claim `roles`, admins `mongrove-admin`:

```yaml
config:
  auth: oidc
  oidc:
    issuer: https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0
    clientId: <application (client) id>
  adminGroups: mongrove-admin
  env:
    MONGROVE_OIDC_GROUPS_CLAIM: roles
    MONGROVE_OIDC_GROUPS_SOURCE: id_token
```

In Mongrove, create the groups `dba` and `devs` (Administration › Groups) with the same ids
as the role values, and give them access to connections. Users who sign in with those roles
join them at once.

### B. Security groups

1. **Token configuration › Add groups claim**: choose **Groups assigned to the application**
   (recommended; it needs the groups to be assigned in *Enterprise applications › Mongrove ›
   Users and groups*, which needs P1 or P2), or *Security groups*. Under **ID**, keep
   **Group ID**.
2. Entra sends the groups' **object ids** (GUIDs). A user in more than 200 groups gets no
   list at all, only a reference: Mongrove then reads no groups and says so in the server
   log. "Groups assigned to the application" avoids this.

Mongrove settings: the claim is `groups`, which is the default. The admins are the object id
of an Entra group, which is a valid Mongrove group id as it is:

```yaml
config:
  auth: oidc
  oidc:
    issuer: https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0
    clientId: <application (client) id>
  adminGroups: <object id of the Entra admin group, e.g. 9a8b7c6d-1234-4f00-8e00-abcdefabcdef>
  env:
    MONGROVE_OIDC_GROUPS_SOURCE: id_token
```

The other object ids appear, after a member's first sign-in, in **Administration › Groups ›
From sign-in**. Link each one to a Mongrove group with a readable name ("Link to group…" or
"Create group").

## 5. Configure Mongrove

The client secret goes in the Secret, never in the values file or the ConfigMap.

**Helm**, with the Secret created by the chart:

```bash
helm upgrade --install mongrove oci://ghcr.io/manuxio/charts/mongrove --version <version> \
  -n mongrove --create-namespace -f my-values.yaml \
  --set secret.create=true \
  --set-string secret.oidcClientSecret='<client secret value>'
```

`my-values.yaml` holds `config.publicUrl`, `ingress.host` (or a route) and the `config`
block from step 4. With your own Secret instead (`existingSecret`), add the key
`MONGROVE_OIDC_CLIENT_SECRET` to it:

```bash
kubectl -n mongrove create secret generic mongrove-secret \
  --from-literal=MONGROVE_SECRET_KEY="$(openssl rand -base64 32)" \
  --from-literal=MONGROVE_OIDC_CLIENT_SECRET='<client secret value>'
```

**kustomize, docker-compose or plain environment**: the same settings as variables:

```bash
MONGROVE_AUTH=oidc
MONGROVE_OIDC_ISSUER=https://login.microsoftonline.com/<tenant id>/v2.0
MONGROVE_OIDC_CLIENT_ID=<application (client) id>
MONGROVE_OIDC_CLIENT_SECRET=<client secret value>      # in the Secret / env file
MONGROVE_OIDC_GROUPS_CLAIM=roles                       # option A only
MONGROVE_OIDC_GROUPS_SOURCE=id_token
MONGROVE_ADMIN_GROUPS=mongrove-admin                   # or the admin group's object id
```

## 6. Check it

1. The server log shows `[auth] OpenID Connect provider ready: https://login.microsoftonline.com/…`.
   If it does not, Mongrove cannot read the issuer's discovery document: check the
   issuer and the egress NetworkPolicy, which must allow `login.microsoftonline.com` on port
   443.
2. Open `https://mongrove.example.com`. You land on Microsoft's sign-in page and come back
   signed in.
3. As an administrator, **Administration › Access** shows each user's last sign-in with
   the roles or groups received.
4. **Sign out** takes you to Microsoft's sign-out page, then back to Mongrove's "signed out"
   page.

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| `AADSTS50011` (redirect URI mismatch) | The redirect URI sent does not match the registered one. `config.publicUrl` must be exactly the URL users open (https, same host, no trailing path). Behind a proxy keep `trustProxy: true`. |
| `AADSTS7000215` (invalid client secret) | The secret's *Secret ID* was copied instead of its *Value*, or the secret expired. |
| `AADSTS50105` (user not assigned) | *Assignment required* is on and the user (or their group) is not assigned to the enterprise application. |
| The server refuses to start, or the log reports an issuer mismatch | Use the **tenant ID** in the issuer, not the domain name, and the `/v2.0` endpoint: `https://login.microsoftonline.com/<tenant id>/v2.0`. Multi-tenant issuers (`common`, `organizations`) are not supported. |
| Signed in, but no roles or groups | Option A: the user has no role assignment. Option B: the groups claim is not configured, or the user is in more than 200 groups: the server log says "overage reference". |
| Sign-out ends on an Entra error page | `https://mongrove.example.com/auth/signed-out` is not registered as a redirect URI (step 1). |
| A non-admin is admin, or the other way round | `adminGroups` must be the exact role value (option A) or group object id (option B), lowercase. |

National clouds use a different host in the issuer, e.g. `https://login.microsoftonline.us/<tenant id>/v2.0`
(US Government), and the egress policy must allow it.

## Rotating the client secret

1. Create a new client secret in the app registration before the old one expires. Both
   work until the old one expires or is deleted.
2. Put the new value in Mongrove's Secret:
   - Helm with `secret.create`: `helm upgrade … --reuse-values --set-string secret.oidcClientSecret='<new value>'`.
     The pods restart by themselves.
   - Your own Secret: update the key `MONGROVE_OIDC_CLIENT_SECRET`, then
     `kubectl -n mongrove rollout restart deploy/mongrove`.
3. Once users sign in fine, delete the old secret in Entra.

Users' sessions survive the restart only with the shared state database (several
replicas). Otherwise they sign in again, silently while their Microsoft session is open.
