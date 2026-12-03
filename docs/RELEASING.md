# npm releases with GitHub OIDC

The package is published from `videoq-jp/langchainjs-cloudflare` through
`.github/workflows/publish.yml`. No npm access token is used.

## Trust configuration

In npm Trusted Publishers, configure this exact tuple:

| Field             | Value                               |
| ----------------- | ----------------------------------- |
| Package           | `@videoq-jp/langchainjs-cloudflare` |
| GitHub owner      | `videoq-jp`                         |
| Repository        | `langchainjs-cloudflare`            |
| Workflow filename | `publish.yml`                       |
| Environment       | `npm`                               |
| Permission        | Direct publish                      |

The GitHub `npm` environment must allow only the `main` branch. Use GitHub-hosted
runners. Only the publish job receives `id-token: write`; preparation has read
permissions. The publisher downloads the prepared artifact and runs its verifier,
without checking out source or installing dependencies. It rejects npm token
environment variables. npm must support trusted publishing (11.5.1 or later).

## Initial package registration

Register a new package with an actual prerelease from a maintainer's authenticated
machine (for example `0.1.0-alpha.0` on the `alpha` tag), then configure the trusted
publisher and publish the stable version through GitHub Actions. Use a verified
CI artifact for the bootstrap; change only its package version in a temporary
copy. Never put that local credential in GitHub Secrets. This bootstrap release
is authenticated locally and is not an OIDC release.

Do not bootstrap by staging the intended stable version and then rejecting it.
When the only version is npm's `0.0.0-stage` placeholder, rejection can unpublish
the entire package, remove its trusted-publisher configuration and trigger npm's
24-hour republish restriction. A staged version also reserves its version number
until rejected. Do not unpublish a bootstrap release to clean up prereleases.

See [npm unpublish policy](https://docs.npmjs.com/policies/unpublish/) and the
[current initial-publish recovery record](PUBLISH-RECOVERY.md).

## Prepare, inspect and publish

1. Set the intended version in `package.json` and `package-lock.json`, update the
   changelog and upstream compatibility records, and push to `main`.
2. Wait for a successful **push CI** run on that exact commit.
3. Dispatch **Publish npm** from `main`, with that full 40-character commit SHA,
   exact package version and matching channel; leave `dry_run` enabled.
4. Review the run summary and `npm-release` artifact (`release.json`, tarball,
   verifier). Check version, source commit, CI URL, contents and SHA-512 integrity.
5. Dispatch again with the same inputs and `dry_run` disabled. The requested
   commit must still be the workflow's main commit. If main advanced, prepare the
   new commit again.
6. Confirm registry metadata, downloaded tarball integrity, intended distribution
   tag and npm provenance. Record the workflow URL in the release notes.

Stable `X.Y.Z` publishes to `latest`; `X.Y.Z-alpha.N` and `X.Y.Z-rc.N` publish to
`alpha` and `rc`. A stable release must advance the existing `latest` version.
An existing version cannot be overwritten. Other release channels are preserved.

If npm publish returns an uncertain result, inspect the registry and provenance
before retrying. Do not unpublish or move existing tags to work around a failure.
A dry run verifies packaging and CI; it does not prove npm OIDC authorization.

## Upstream compatibility

npm versions use independent SemVer: patch for compatible fixes, minor for new
features, and major for breaking changes after 1.0. Before 1.0, use a minor bump
for breaking changes and document them explicitly. Keep stable releases free of
`-js.N` suffixes, which npm treats as prereleases.

Track the Python distribution version and pinned upstream Git commit separately
from npm release numbers. The initial npm version is `0.1.0`; it is not an
upstream Python version. A matching number identifies the intended upstream
baseline, but does not by itself prove identical runtime behavior. Publish the
compatibility tests and documented differences alongside that baseline.

Cloudflare contains several Python distributions with different release numbers;
`langchain-cloudflare` is the primary baseline. D1 checkpoint and LangMem
Vectorize compatibility must also be recorded. See [UPSTREAM-MAP.md](UPSTREAM-MAP.md)
and [PORTING.md](PORTING.md).
