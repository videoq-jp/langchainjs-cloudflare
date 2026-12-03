/** Verify the upstream checkout is the clean commit pinned by the gitlink. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const relative = "upstream/langchain-cloudflare";
const submodule = join(root, relative);
function git(args: string[], cwd = root): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
if (!existsSync(submodule) || !readdirSync(submodule).length)
  throw new Error(
    "Upstream is missing. Run git submodule update --init --recursive",
  );
const indexed = git(["ls-files", "--stage", "--", relative]);
const match = /^160000 ([a-f0-9]{40}) 0\t/.exec(indexed);
if (!match) throw new Error("Upstream must be a tracked git submodule");
const current = git(["rev-parse", "HEAD"], submodule);
if (current !== match[1])
  throw new Error("Upstream checkout differs from the staged gitlink");
if (git(["status", "--porcelain"], submodule))
  throw new Error("Upstream reference checkout must be clean");
console.log(`${relative}: clean pinned commit ${current}`);

const baseline = JSON.parse(
  readFileSync(join(root, "docs/upstream-compatibility.json"), "utf8"),
) as {
  repository: string;
  commit: string;
  distributions: Record<string, string>;
};
if (
  baseline.repository !==
    "https://github.com/cloudflare/langchain-cloudflare" ||
  baseline.commit !== current
)
  throw new Error(
    "Published upstream baseline must match the pinned reference",
  );
for (const [name, version] of Object.entries(baseline.distributions)) {
  if (!/^[a-z][a-z0-9-]*$/.test(name))
    throw new Error("Invalid distribution name");
  const project = readFileSync(
    join(submodule, "libs", name, "pyproject.toml"),
    "utf8",
  );
  if (
    !project.includes(`name = "${name}"`) ||
    !project.includes(`version = "${version}"`)
  )
    throw new Error(`Upstream version mismatch for ${name}`);
}
console.log("Published Python release baseline matches the pinned source");
