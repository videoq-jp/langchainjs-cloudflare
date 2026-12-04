# Initial npm publication recovery

## Completed publication

Stable [`0.1.0`](https://www.npmjs.com/package/@videoq-jp/langchainjs-cloudflare/v/0.1.0)
was published through GitHub OIDC on 2026-12-05 JST.

- Successful workflow: [47405540794](https://github.com/videoq-jp/langchainjs-cloudflare/actions/runs/47405540794).
- Source commit: `bb8ffd9ecb6339991e8ded12db372f13dfd7729a`, after full main CI.
- Public tarball equals the CI release artifact byte-for-byte; SHA-512:
  `sha512-Z+D36MiMykpCzMfR+/amMK0cGiBG/dLnRUqTLUGIhExYYz2VOBjgnEwsdRbkHPdjMyKNOaJjbaIiwoy3WdWbzQ==`.
- Public provenance identifies this repository, `.github/workflows/publish.yml`,
  `refs/heads/main`, the source commit above and the successful workflow run.
- `latest` is `0.1.0`; `alpha` remains `0.1.0-alpha.0`. The locally authenticated
  bootstrap alpha remains published. The trusted publisher is configured for
  this repository's `publish.yml` and `npm` environment. No npm token was added
  to GitHub Secrets.

The historical incident and recovery procedure below are retained for maintainers.

## Observed state

- The initial stage was `0.1.0`, ID `7c8919a8-bf55-4ee6-886b-3937dc3a0746`.
- Rejecting that stage unpublished the only placeholder, `0.0.0-stage`, at
  `2026-12-03T18:01:28.983Z`. Its trusted-publisher configuration was also removed.
- The registry tombstone records that time and only `0.0.0-stage` as unpublished.
- A subsequent locally authenticated `0.1.0-alpha.0` publish failed with E409.
  That alpha version is not published either.
- Under npm's 24-hour unpublish restriction, the earliest republish attempt is
  **2026-12-04 18:01:28.983 UTC / 2026-12-05 03:01:28.983 JST**. Allow a small
  margin and inspect current registry state before any retry.
- CI and dry runs succeeded. The last real publish attempt,
  [47169584923](https://github.com/videoq-jp/langchainjs-cloudflare/actions/runs/47169584923),
  prepared a verified artifact, then failed authentication after trust removal.
  Its tarball must not be confused with a public registry release.

## Resume after the restriction

1. Inspect current main, registry metadata and staged versions. Do not rename the
   package or unpublish anything to work around the restriction.
2. Wait for successful CI on current main. The `npm-package` artifact is produced
   by the Node 26 package job; the full CI must be green before releasing.
3. Download that CI run's `npm-package` artifact. From a temporary extracted copy,
   change only `package.json` version to `0.1.0-alpha.0`; retain the exact verified
   code. Authenticate locally with `npm login --auth-type=web` if necessary.
4. Publish that bootstrap with `--access public --tag alpha --ignore-scripts`.
   Confirm public registry metadata and downloaded tarball integrity before
   proceeding. If the result is uncertain, inspect the registry instead of
   blindly retrying.
5. Recreate the exact trusted publisher from [RELEASING.md](RELEASING.md), using
   npm's required interactive 2FA. Verify it exists. Keep the bootstrap published.
6. Recheck the public bootstrap and npm trusted publisher. Ensure
   `RELEASE_AUTOMATION_ENABLED=true`. Create a GitHub release `v0.1.0` targeting
   the exact fully green main commit whose package version is `0.1.0`, then
   dispatch **Publish npm**. It resolves and rechecks that released source;
   the new workflow has no version/commit/dry-run inputs. No npm token is
   added to GitHub. Subsequent version updates use Release Please.
7. Verify the workflow, public version, `latest`/unchanged `alpha` tag, tarball
   SHA-512 and provenance (repository, workflow, source commit, run). Only then
   create the GitHub release and update this status record.

The recovery requires npm's time restriction to expire and the maintainer's
interactive authentication for the initial publish and trust setup. No scheduled
job or token-based CI workaround has been installed.
