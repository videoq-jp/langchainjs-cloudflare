import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const repository = "videoq-jp/langchainjs-cloudflare";
export function releaseChannel(version) {
  const part = "(?:0|[1-9]\\d*)";
  const match = new RegExp(
    `^${part}\\.${part}\\.${part}-(alpha|rc)\\.${part}$`,
  ).exec(version ?? "");
  if (new RegExp(`^${part}\\.${part}\\.${part}$`).test(version ?? ""))
    return "latest";
  assert(match, "Only canonical stable, alpha or rc versions are allowed");
  return match[1];
}
export function validateRequest(env) {
  assert.equal(env.GITHUB_REPOSITORY, repository, "Unexpected repository");
  assert.equal(
    env.GITHUB_EVENT_NAME,
    "workflow_dispatch",
    "Manual dispatch required",
  );
  assert.equal(env.GITHUB_REF, "refs/heads/main", "Run the workflow from main");
  assert.match(
    env.INPUT_COMMIT ?? "",
    /^[a-f0-9]{40}$/,
    "Use a full commit SHA",
  );
  assert.equal(
    env.INPUT_COMMIT,
    env.GITHUB_SHA,
    "Requested commit must be the workflow/main commit (provenance must match)",
  );
  assert(
    ["alpha", "rc", "latest"].includes(env.INPUT_CHANNEL),
    "Select alpha, rc or latest explicitly",
  );
  assert.equal(
    releaseChannel(env.INPUT_VERSION),
    env.INPUT_CHANNEL,
    "Version and channel must match",
  );
  assert(["true", "false"].includes(env.DRY_RUN), "dry_run must be boolean");
}
export function validatePackage(pkg, version, channel) {
  assert.equal(releaseChannel(version), channel);
  assert.equal(pkg.name, "@videoq-jp/langchainjs-cloudflare");
  assert.equal(pkg.version, version, "Confirm the checked-out package version");
  assert.equal(pkg.repository?.url, `git+https://github.com/${repository}.git`);
  if (pkg.publishConfig?.tag) assert.equal(pkg.publishConfig.tag, channel);
  assert.equal(pkg.publishConfig?.access, "public");
}
export function successfulCheck(runs, sha) {
  const run = runs.find(
    (run) =>
      run.head_sha === sha &&
      run.head_branch === "main" &&
      run.event === "push" &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      run.path === ".github/workflows/ci.yml",
  );
  assert(
    run,
    "The same main commit must have a successful push CI run before release",
  );
  return run;
}
export function validatePack(pack, version) {
  assert.equal(pack.name, "@videoq-jp/langchainjs-cloudflare");
  assert.equal(pack.version, version);
  assert.equal(
    pack.filename,
    `videoq-jp-langchainjs-cloudflare-${version}.tgz`,
  );
  assert.match(pack.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
  assert(pack.files.length > 0);
  assert(
    pack.files.every((file) => !file.path.split("/").includes("..")),
    "Unsafe package path",
  );
  assert(
    pack.files.every(
      (file) =>
        [
          "LICENSE",
          "NOTICE",
          "README.md",
          "CHANGELOG.md",
          "package.json",
        ].includes(file.path) ||
        /^(dist|docs|examples)\/[a-zA-Z0-9_./-]+$/.test(file.path),
    ),
    "Unexpected package file",
  );
  assert(pack.files.some((file) => file.path === "dist/index.js"));
  assert(pack.files.some((file) => file.path === "dist/index.cjs"));
  assert(pack.files.some((file) => file.path === "dist/index.d.ts"));
  assert(pack.files.some((file) => file.path === "dist/index.d.cts"));
}
function command(name, args) {
  const result = spawnSync(name, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(result.status, 0, `${name} failed: ${result.stderr}`);
  return result.stdout;
}
export function normalizeRegistryMetadata(data) {
  if (data.time?.unpublished) {
    const removed = new Date(data.time.unpublished.time);
    assert(!Number.isNaN(removed.getTime()), "Invalid npm unpublish timestamp");
    const earliest = new Date(
      removed.getTime() + 24 * 60 * 60 * 1000,
    ).toISOString();
    throw new Error(
      `Package was unpublished. npm blocks republishing for 24 hours (earliest ${earliest}). Bootstrap a new version and configure trusted publishing before an OIDC release.`,
    );
  }
  assert(
    data.versions && data["dist-tags"],
    "Incomplete registry metadata; do not assume package is unpublished",
  );
  return data;
}
async function registry() {
  const response = await fetch(
    `https://registry.npmjs.org/@videoq-jp%2flangchainjs-cloudflare?release=${Date.now()}`,
  );
  if (response.status === 404) return { versions: {}, "dist-tags": {} };
  assert(response.ok, `Registry metadata failed: ${response.status}`);
  return normalizeRegistryMetadata(await response.json());
}
async function prepare() {
  const env = process.env;
  validateRequest(env);
  assert.equal(command("git", ["rev-parse", "HEAD"]).trim(), env.INPUT_COMMIT);
  const pkg = JSON.parse(fs.readFileSync("package.json"));
  validatePackage(pkg, env.INPUT_VERSION, env.INPUT_CHANNEL);
  // Search-index filters can omit newly completed runs. Read the latest page, then
  // enforce the exact SHA/main/push/success/workflow contract in successfulCheck.
  // If the matching run is absent from this bounded page, preparation fails closed.
  const response = await fetch(
    `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs?per_page=100`,
    {
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    },
  );
  assert(response.ok, `Checks lookup failed: ${response.status}`);
  const check = successfulCheck(
    (await response.json()).workflow_runs,
    env.INPUT_COMMIT,
  );
  const before = await registry();
  if (env.INPUT_CHANNEL === "latest" && before["dist-tags"].latest) {
    const previous = before["dist-tags"].latest.split(".").map(Number);
    const next = pkg.version.split(".").map(Number);
    const difference = next.findIndex(
      (part, index) => part !== previous[index],
    );
    assert(
      difference >= 0 && next[difference] > previous[difference],
      "latest must advance; never downgrade",
    );
  }
  if (env.DRY_RUN === "false")
    assert(
      !Object.hasOwn(before.versions, pkg.version),
      "Version already published; never republish",
    );
  const release = path.join(env.RUNNER_TEMP, "cloudflare-release");
  fs.mkdirSync(release, { recursive: true });
  command("npm", ["ci", "--ignore-scripts"]);
  command("npm", ["run", "build"]);
  const packed = JSON.parse(
    command("npm", [
      "pack",
      "--ignore-scripts",
      "--json",
      "--pack-destination",
      release,
    ]),
  );
  const pack = Array.isArray(packed) ? packed[0] : Object.values(packed)[0];
  validatePack(pack, pkg.version);
  const data = fs.readFileSync(path.join(release, pack.filename));
  assert.equal(
    `sha512-${createHash("sha512").update(data).digest("base64")}`,
    pack.integrity,
  );
  const report = {
    upstream: JSON.parse(
      fs.readFileSync("docs/upstream-compatibility.json", "utf8"),
    ),
    commit: env.INPUT_COMMIT,
    version: pkg.version,
    channel: env.INPUT_CHANNEL,
    dryRun: env.DRY_RUN === "true",
    checks: check.html_url,
    filename: pack.filename,
    integrity: pack.integrity,
    previousTags: Object.fromEntries(
      ["latest", "alpha", "rc"]
        .filter((tag) => Object.hasOwn(before["dist-tags"], tag))
        .map((tag) => [tag, before["dist-tags"][tag]]),
    ),
  };
  fs.writeFileSync(
    path.join(release, "release.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  fs.copyFileSync(new URL(import.meta.url), path.join(release, "verify.mjs"));
  console.log(JSON.stringify(report, null, 2));
  fs.appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `### Release preparation\n\nCommit: ${report.commit}\n\nVersion: ${report.version}\n\nChannel: ${report.channel}\n\nDry run: ${report.dryRun}\n\n[Checks](${report.checks})\n`,
  );
}
/** The publisher validates the downloaded artifact before invoking npm. */
export function validatePreparedRelease(report, env) {
  validateRequest(env);
  assert.equal(env.DRY_RUN, "false");
  assert.equal(report.dryRun, false);
  assert.equal(report.commit, env.GITHUB_SHA);
  assert.equal(report.version, env.INPUT_VERSION);
  assert.equal(report.channel, env.INPUT_CHANNEL);
  assert.equal(
    report.filename,
    `videoq-jp-langchainjs-cloudflare-${report.version}.tgz`,
  );
  assert.match(report.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
}
export function publishedMetadataReady(data, report) {
  assert.equal(releaseChannel(report.version), report.channel);
  const version = data.versions?.[report.version];
  if (!version || data["dist-tags"]?.[report.channel] !== report.version)
    return false;
  for (const tag of ["latest", "alpha", "rc"]) {
    if (tag !== report.channel)
      assert.equal(
        data["dist-tags"][tag],
        report.previousTags[tag],
        `${tag} changed unexpectedly`,
      );
  }
  assert.equal(version.dist.integrity, report.integrity);
  return true;
}
async function publish() {
  const report = JSON.parse(fs.readFileSync("release.json"));
  validatePreparedRelease(report, process.env);
  const bytes = fs.readFileSync(report.filename);
  assert.equal(
    `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    report.integrity,
  );
  assert(
    !process.env.NODE_AUTH_TOKEN && !process.env.NPM_TOKEN,
    "Publishing must use OIDC, not a token",
  );
  assert(
    process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
    "GitHub Actions OIDC is required",
  );
  console.log(
    command("npm", [
      "publish",
      report.filename,
      "--provenance",
      "--tag",
      report.channel,
      "--access",
      "public",
      "--ignore-scripts",
      "--registry",
      "https://registry.npmjs.org/",
    ]),
  );
}
async function verify() {
  const release = process.argv[3];
  const report = JSON.parse(
    fs.readFileSync(path.join(release, "release.json")),
  );
  for (let attempt = 0; attempt < 36; attempt++) {
    const data = await registry(),
      version = data.versions?.[report.version];
    if (publishedMetadataReady(data, report)) {
      const response = await fetch(version.dist.tarball);
      if (response.ok) {
        assert.equal(
          `sha512-${createHash("sha512")
            .update(Buffer.from(await response.arrayBuffer()))
            .digest("base64")}`,
          report.integrity,
        );
        console.log(
          `Verified public @videoq-jp/langchainjs-cloudflare@${report.version}, ${report.channel} tag and unchanged other channels`,
        );
        return;
      }
      assert.equal(
        response.status,
        404,
        `Tarball fetch failed: ${response.status}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw Error(
    "Publish returned, but registry verification timed out; inspect registry before any retry",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  if (process.argv[2] === "prepare") await prepare();
  else if (process.argv[2] === "publish") await publish();
  else if (process.argv[2] === "verify") await verify();
  else throw Error("Use prepare, publish or verify /path/to/release");
}
