# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability** (or go to
<https://github.com/manuxio/mongrove/security/advisories/new>). Only the maintainers can see
the report.

A useful report includes:

- the affected version (desktop app or server mode, release or commit);
- what an attacker can do, and what they need first (a saved connection, a server-mode
  account, network access, a crafted file or document…);
- steps or a proof of concept to reproduce it;
- any suggested fix.

## What happens next

- We aim to acknowledge the report within 7 days and to share a first assessment soon after.
- We work on the fix in a private fork linked to the advisory and keep you updated.
- When the fix is released, we publish a GitHub Security Advisory (with a CVE when it
  applies) and credit you, unless you prefer to stay anonymous.

Please give us reasonable time to release a fix before disclosing the problem publicly.

## Supported versions

Mongrove is before 1.0: security fixes go into the latest release only. Please check that
the problem still exists in the latest release or on `main` before reporting it.

## Scope

In scope: the desktop app, server mode (including authentication, sessions, the MCP
endpoint and the HTTP API), the Docker image built from this repository's `Dockerfile` and
the manifests in `deploy/`.

Out of scope:

- vulnerabilities in a dependency that do not affect Mongrove: report them upstream (if
  Mongrove is affected, report it here too);
- a MongoDB server's own configuration or behaviour;
- attacks that need control of the user's machine or of an administrator account, unless
  Mongrove makes them worse.

## Verifying a release

Every file attached to a release comes with signed build provenance: see
[docs/releasing.md](docs/releasing.md#verifying-a-release) for how to verify that it was
built by this repository's release workflow.
