/** Verify the upstream checkout is the clean commit pinned by the gitlink. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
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
