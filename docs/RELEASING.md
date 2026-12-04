# npm releases with GitHub OIDC

Repository operations follow [the automatic release policy](../.github/releases.md),
matching `videoq-jp/langchainjs-postgres`. Conventional Commit PR titles determine
independent npm SemVer updates; Python versions and the source commit remain in
[upstream-compatibility.json](upstream-compatibility.json).

## Normal release flow

1. A normal PR passes CI and enters the protected main Merge Queue.
2. After main CI succeeds, **Release** maintains a version/changelog PR using
   Release Please and the repository-scoped GitHub App. It waits until the current
   npm version is public before proposing another release.
3. The release PR passes the same CI and queue; Release creates the GitHub release.
4. **Publish npm** resolves the released tag and verifies all required CI jobs on
   that exact source commit. A separate read-only build job installs reviewed
   tools, checks dependency signatures, builds and uploads an immutable tarball.
5. Only the publishing job receives `id-token: write`. It uses the `npm`
   environment, publishes without npm access-token Secrets or lifecycle scripts,
   and verifies public version, `latest` tag and SHA-512 integrity.

Release and publication reconcile hourly and support manual dispatch. A skipped
candidate means there is no eligible released version, not a successful npm
publication. Inspect an actual successful publish job and public provenance.
Do not retry an uncertain publication before checking registry integrity.

## npm trust configuration

| Field             | Value                               |
| ----------------- | ----------------------------------- |
| Package           | `@videoq-jp/langchainjs-cloudflare` |
| GitHub owner      | `videoq-jp`                         |
| Repository        | `langchainjs-cloudflare`            |
| Workflow filename | `publish.yml`                       |
| Environment       | `npm`                               |
| Permission        | Direct publish                      |

The GitHub `npm` environment permits only main. Use GitHub-hosted runners and the
reviewed Node/npm versions in `.github/runtime-versions.json`. Do not add an npm
access token to GitHub. Configuration alone does not prove a successful OIDC
publication.

## Initial publication and current status

Stable `0.1.0` was published successfully with OIDC on 2026-12-05 JST.
The [publication record](PUBLISH-RECOVERY.md) links the successful run, source
commit and verified npm artifact. Initial registration and trust restoration are
complete. The following bootstrap guidance is retained for future setup recovery.

Bootstrap with a real `0.1.0-alpha.0` from a verified CI artifact using a
maintainer's local authentication, then retain that release and configure trust.
Never reject the only initial stage or unpublish the bootstrap: doing so can
remove the package and trust configuration and impose a 24-hour restriction.

For the first stable release, use a successful full main CI commit whose manifest
is still `0.1.0`. Create its `v0.1.0` GitHub release only after bootstrap/trust are
ready, then dispatch **Publish npm**. The publisher supports the initial stable
release when alpha exists but `latest` does not. Subsequent releases follow the
automatic version-PR flow. `RELEASE_AUTOMATION_ENABLED` controls both release and
publish reconciliation; see the release policy for stopping and recovering.

The CI `npm-package` artifact comes from the Node 26 consumer check; other Node
lines have separate named artifacts. They are packaging evidence, not npm
publication. Local workerd/D1, Python contract, binding type and installed ESM/CJS
checks remain required in CI.

## Documentation release checks

`npm run test:package` checks the README inside the tarball for the public npm
install command, rejects pending-publication/local-tgz installation guidance and
requires its linked core guides to be included. A main-only documentation change
does not update an already published tarball or npm README. Ship consumer-facing
documentation corrections in a patch release (`fix:`) when they must reach npm.
After publishing, inspect both registry `readme` and the new tarball README, and
run the documented install command in an empty directory before closing the issue.
Keep historical incident records clearly separated from current install guidance.
