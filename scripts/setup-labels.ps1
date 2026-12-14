# Creates or updates the GitHub labels used by Mongrove.
# Requires the GitHub CLI (gh), authenticated. Safe to run again: existing labels are updated.
# Usage (from the repository folder):
#   powershell -ExecutionPolicy Bypass -File scripts\setup-labels.ps1
# Run it on another repository (a fork, for testing) with:
#   powershell -ExecutionPolicy Bypass -File scripts\setup-labels.ps1 -Repo owner/name

param([string]$Repo = "manuxio/mongrove")

$labels = @(
  # Type
  @{ n = "bug";              c = "d73a4a"; d = "Something does not work as documented" },
  @{ n = "feature";          c = "1d76db"; d = "New feature or change to an existing one" },
  @{ n = "proposal";         c = "c5def5"; d = "Feature file only: design under discussion, no code yet" },
  @{ n = "documentation";    c = "0075ca"; d = "Documentation and feature files" },
  @{ n = "translation";      c = "bfd4f2"; d = "New language or translation fixes" },
  @{ n = "security";         c = "b60205"; d = "Security issue or hardening" },
  @{ n = "performance";      c = "fbca04"; d = "Speed, memory or load on the server" },
  @{ n = "question";         c = "d876e3"; d = "Question about using or building Mongrove" },

  # Status
  @{ n = "needs-triage";     c = "ededed"; d = "Not reviewed by a maintainer yet" },
  @{ n = "accepted";         c = "0e8a16"; d = "Agreed to belong in Mongrove: anyone can work on it" },
  @{ n = "in-progress";      c = "5319e7"; d = "Someone is working on it" },
  @{ n = "blocked";          c = "000000"; d = "Waiting on something else" },
  @{ n = "good first issue"; c = "7057ff"; d = "Good for newcomers" },
  @{ n = "help wanted";      c = "008672"; d = "Extra attention is needed" },
  @{ n = "duplicate";        c = "cfd3d7"; d = "This issue or pull request already exists" },
  @{ n = "wontfix";          c = "ffffff"; d = "Will not be done (see the discussion)" },

  # Area (same names as the 'area' field of feature files)
  @{ n = "area: connections";   c = "c2e0c6"; d = "Connections, authentication, TLS, SSH tunnels" },
  @{ n = "area: explorer";      c = "c2e0c6"; d = "Tree of connections, databases and collections" },
  @{ n = "area: query";         c = "c2e0c6"; d = "Query fields, run, pagination, query code, explain" },
  @{ n = "area: results";       c = "c2e0c6"; d = "Tree and table views of results" },
  @{ n = "area: documents";     c = "c2e0c6"; d = "Document editor, copy and paste, bulk changes" },
  @{ n = "area: aggregation";   c = "c2e0c6"; d = "Aggregation editor" },
  @{ n = "area: shell";         c = "c2e0c6"; d = "SmartShell" },
  @{ n = "area: history";       c = "c2e0c6"; d = "Query history and saved queries" },
  @{ n = "area: import-export"; c = "c2e0c6"; d = "Import and export" },
  @{ n = "area: gridfs";        c = "c2e0c6"; d = "GridFS buckets" },
  @{ n = "area: users";         c = "c2e0c6"; d = "Users and roles" },
  @{ n = "area: server-status"; c = "c2e0c6"; d = "Server status, current operations, profiler" },
  @{ n = "area: safety";        c = "c2e0c6"; d = "Production protection, read-only mode, confirmations" },
  @{ n = "area: settings";      c = "c2e0c6"; d = "Settings, windows, sessions" },
  @{ n = "area: mcp";           c = "c2e0c6"; d = "Built-in MCP server" },
  @{ n = "area: i18n";          c = "c2e0c6"; d = "Translation system and language handling" },
  @{ n = "area: build";         c = "c2e0c6"; d = "Build, packaging, installers, CI" },

  # Platform
  @{ n = "platform: windows";   c = "fef2c0"; d = "Only on Windows" },
  @{ n = "platform: macos";     c = "fef2c0"; d = "Only on macOS" },
  @{ n = "platform: linux";     c = "fef2c0"; d = "Only on Linux" }
)

foreach ($l in $labels) {
  gh label create $l.n --repo $Repo --color $l.c --description $l.d --force | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host "ok  $($l.n)" } else { Write-Host "ERR $($l.n)" }
}
