import test from "node:test";
import assert from "node:assert/strict";
import {
  releaseChannel,
  normalizeRegistryMetadata,
  validateRequest,
  successfulCheck,
  validatePack,
  validatePreparedRelease,
  publishedMetadataReady,
} from "./release.mjs";
const sha = "a".repeat(40);
const env = {
  GITHUB_REPOSITORY: "videoq-jp/langchainjs-cloudflare",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  INPUT_COMMIT: sha,
  GITHUB_SHA: sha,
  INPUT_VERSION: "0.4.4",
  INPUT_CHANNEL: "latest",
  DRY_RUN: "false",
};
const report = {
  commit: sha,
  version: "0.4.4",
  channel: "latest",
  dryRun: false,
  filename: "videoq-jp-langchainjs-cloudflare-0.4.4.tgz",
  integrity: "sha512-YWJj",
  previousTags: { rc: "0.4.4-rc.0" },
};
test("publish request must match repository, main, exact SHA and version channel", () => {
  validateRequest(env);
  for (const [key, value] of Object.entries({
    GITHUB_REPOSITORY: "attacker/fork",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REF: "refs/heads/topic",
    INPUT_COMMIT: "b".repeat(40),
    INPUT_CHANNEL: "rc",
    DRY_RUN: "yes",
  }))
    assert.throws(() => validateRequest({ ...env, [key]: value }));
  for (const version of [
    "v0.4.4",
    "0.4.4+build",
    "0.4.4-unknown.0",
    "00.4.4",
    "0.4.4-rc.01",
  ])
    assert.throws(() => releaseChannel(version));
  assert.equal(releaseChannel("0.4.4-rc.0"), "rc");
});
test("successful CI must belong to the same main push commit and workflow", () => {
  const run = {
    head_sha: sha,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
    path: ".github/workflows/ci.yml",
  };
  assert.equal(successfulCheck([run], sha), run);
  for (const [key, value] of Object.entries({
    head_sha: "b".repeat(40),
    head_branch: "topic",
    event: "pull_request",
    conclusion: "failure",
    path: ".github/workflows/other.yml",
  }))
    assert.throws(() => successfulCheck([{ ...run, [key]: value }], sha));
});
test("artifact must contain all four public entrypoints and only intended files", () => {
  const pack = {
    name: "@videoq-jp/langchainjs-cloudflare",
    version: "0.4.4",
    filename: report.filename,
    integrity: report.integrity,
    files: [
      "dist/index.js",
      "dist/index.cjs",
      "dist/index.d.ts",
      "dist/index.d.cts",
      "README.md",
    ].map((path) => ({ path })),
  };
  validatePack(pack, "0.4.4");
  assert.throws(() =>
    validatePack(
      { ...pack, files: [...pack.files, { path: ".npmrc" }] },
      "0.4.4",
    ),
  );
  assert.throws(() =>
    validatePack({ ...pack, files: pack.files.slice(1) }, "0.4.4"),
  );
});
test("publisher rejects mismatched or dry-run prepared artifacts", () => {
  validatePreparedRelease(report, env);
  for (const [key, value] of Object.entries({
    commit: "b".repeat(40),
    version: "0.4.5",
    channel: "rc",
    dryRun: true,
    filename: "../package.tgz",
    integrity: "wrong",
  }))
    assert.throws(() =>
      validatePreparedRelease({ ...report, [key]: value }, env),
    );
});
test("registry verification checks integrity and preserves other distribution tags", () => {
  const data = {
    versions: { "0.4.4": { dist: { integrity: report.integrity } } },
    "dist-tags": { latest: "0.4.4", rc: "0.4.4-rc.0" },
  };
  assert.equal(publishedMetadataReady(data, report), true);
  assert.equal(
    publishedMetadataReady({ ...data, versions: {} }, report),
    false,
  );
  assert.throws(() =>
    publishedMetadataReady(
      { ...data, "dist-tags": { latest: "0.4.4", rc: "0.4.5-rc.0" } },
      report,
    ),
  );
  assert.throws(() =>
    publishedMetadataReady(
      {
        ...data,
        versions: { "0.4.4": { dist: { integrity: "sha512-other" } } },
      },
      report,
    ),
  );
});

test("registry tombstones fail with the unpublish cooldown instead of permitting publication", () => {
  assert.throws(
    () =>
      normalizeRegistryMetadata({
        time: { unpublished: { time: "2026-12-03T18:01:28.983Z" } },
      }),
    /earliest 2026-12-04T18:01:28.983Z/,
  );
  assert.throws(
    () => normalizeRegistryMetadata({}),
    /Incomplete registry metadata/,
  );
  const data = { versions: {}, "dist-tags": {} };
  assert.equal(normalizeRegistryMetadata(data), data);
});
