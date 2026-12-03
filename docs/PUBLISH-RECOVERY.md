# Initial npm publication recovery

Status on 2026-12-04 JST: the stable `0.1.0` package has **not** been published.
No successful Cloudflare OIDC publication is claimed. Postgres `0.3.2` has an
existing successful OIDC publication; see its repository's release documentation.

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
2. Wait for successful CI on current main. The publishing workflow deliberately
   refuses tombstones, so complete bootstrap before its release dry run.
3. Download that CI run's `npm-package` artifact. From a temporary extracted copy,
   change only `package.json` version to `0.1.0-alpha.0`; retain the exact verified
   code. Authenticate locally with `npm login --auth-type=web` if necessary.
4. Publish that bootstrap with `--access public --tag alpha --ignore-scripts`.
   Confirm public registry metadata and downloaded tarball integrity before
   proceeding. If the result is uncertain, inspect the registry instead of
   blindly retrying.
5. Recreate the exact trusted publisher from [RELEASING.md](RELEASING.md), using
   npm's required interactive 2FA. Verify it exists. Keep the bootstrap published.
6. Run and inspect a normal release dry run for `0.1.0`, then dispatch the stable
   release with `dry_run: false`, the exact main SHA and `latest`. No npm token is added to GitHub.
7. Verify the workflow, public version, `latest`/unchanged `alpha` tag, tarball
   SHA-512 and provenance (repository, workflow, source commit, run). Only then
   create the GitHub release and update this status record.

The recovery requires npm's time restriction to expire and the maintainer's
interactive authentication for the initial publish and trust setup. No scheduled
job or token-based CI workaround has been installed.
