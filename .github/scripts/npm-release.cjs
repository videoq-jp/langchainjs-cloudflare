const nodeProcess = require("node:process");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, renameSync } = require("node:fs");
const { resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const {
  PACKAGE,
  compareVersions,
  registryVersion,
} = require("./release-policy.cjs");

function requirePackage(manifest, version) {
  compareVersions(version, version);
  if (manifest.name !== PACKAGE || manifest.version !== version)
    throw new Error("Unexpected tarball name or version.");
}

function packedPackage(output, version) {
  // npm 12 returns an object keyed by package name; older npm returns an array.
  const packed = Array.isArray(output) ? output[0] : output?.[PACKAGE];
  if (!packed) throw new Error("npm pack did not report the expected package.");
  requirePackage(packed, version);
  if (!/^[a-zA-Z0-9._-]+\.tgz$/.test(packed.filename))
    throw new Error("Invalid tarball filename.");
  return packed;
}

function pack(version) {
  requirePackage(JSON.parse(readFileSync("package.json", "utf8")), version);
  mkdirSync("release-artifact", { recursive: true });
  const packResult = JSON.parse(
    execFileSync(
      "npm",
      [
        "pack",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        "release-artifact",
      ],
      { encoding: "utf8" },
    ),
  );
  const packed = packedPackage(packResult, version);
  renameSync(
    resolve("release-artifact", packed.filename),
    "release-artifact/package.tgz",
  );
}

async function latestVersion(fetch = globalThis.fetch) {
  const response = await fetch(
    `https://registry.npmjs.org/${encodeURIComponent(PACKAGE)}/latest`,
    {
      signal: globalThis.AbortSignal.timeout(30000),
      headers: { "Cache-Control": "no-cache" },
    },
  );
  if (response.status === 404) {
    const metadata = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(PACKAGE)}`,
      { signal: globalThis.AbortSignal.timeout(30000) },
    );
    if (!metadata.ok)
      throw new Error(
        "Initial npm registration is required before OIDC publishing",
      );
    const data = await metadata.json();
    if (
      data.time?.unpublished ||
      !Object.keys(data.versions || {}).some((v) => v !== "0.0.0-stage")
    )
      throw new Error(
        "A real bootstrap release must remain published before OIDC publishing",
      );
    return null;
  }
  if (!response.ok)
    throw new Error(`Cannot determine npm latest: ${response.status}`);
  const metadata = await response.json();
  if (metadata.name !== PACKAGE) throw new Error("Unexpected latest package.");
  return metadata.version;
}

function requireForwardVersion(latest, version) {
  compareVersions(version, version);
  if (latest === null) return;
  const prerelease =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(?:alpha|rc)\.(0|[1-9]\d*)$/.exec(
      latest,
    );
  const baseline = prerelease
    ? `${prerelease[1]}.${prerelease[2]}.${prerelease[3]}`
    : latest;
  const order = compareVersions(baseline, version);
  if (order > 0 || (order === 0 && !prerelease))
    throw new Error("Refusing to move npm latest backwards.");
}

function verifyIntegrity(published, integrity) {
  if (published.dist.integrity !== integrity)
    throw new Error(
      "The published version exists with different bytes; refusing to overwrite or claim success.",
    );
}

async function publish(version) {
  const tarball = resolve("release-artifact/package.tgz");
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOf", tarball, "package/package.json"], {
      encoding: "utf8",
    }),
  );
  requirePackage(manifest, version);
  const integrity = `sha512-${createHash("sha512").update(readFileSync(tarball)).digest("base64")}`;
  const existing = await registryVersion(version);
  if (existing) {
    verifyIntegrity(existing, integrity);
    nodeProcess.stdout.write(`Already published: ${PACKAGE}@${version}\n`);
    return;
  }
  const latest = await latestVersion();
  requireForwardVersion(latest, version);
  execFileSync(
    "npm",
    [
      "publish",
      tarball,
      "--access",
      "public",
      "--tag",
      "latest",
      "--provenance",
      "--ignore-scripts",
    ],
    { stdio: "inherit" },
  );
  // Registry publication is asynchronous. Never retry an npm publish in this nodeProcess.
  for (let attempt = 0; attempt < 40; attempt++) {
    const published = await registryVersion(version);
    if (published) {
      verifyIntegrity(published, integrity);
      if ((await latestVersion()) !== version)
        throw new Error(
          "Published bytes match but npm latest has not converged; inspect before changing tags.",
        );
      nodeProcess.stdout.write(
        `Verified ${PACKAGE}@${version}: ${integrity}\n`,
      );
      return;
    }
    await delay(15000);
  }
  throw new Error(
    "npm accepted the publish but it is not visible yet. The hourly reconciliation will check again.",
  );
}

if (require.main === module) {
  const command = nodeProcess.argv[2];
  const version = nodeProcess.env.RELEASE_VERSION;
  Promise.resolve()
    .then(() => {
      if (command === "pack") return pack(version);
      if (command === "publish") return publish(version);
      throw new Error("Expected pack or publish.");
    })
    .catch((error) => {
      nodeProcess.stderr.write(`${error.stack}\n`);
      nodeProcess.exitCode = 1;
    });
}

module.exports = {
  requirePackage,
  verifyIntegrity,
  packedPackage,
  latestVersion,
  requireForwardVersion,
};
