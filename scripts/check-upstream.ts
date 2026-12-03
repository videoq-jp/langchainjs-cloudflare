/**
 * Verifies the `upstream/langchain-cloudflare` submodule is checked out.
 *
 * `langchainjs-cloudflare` is a hand-maintained TypeScript port of
 * https://github.com/cloudflare/langchain-cloudflare. The submodule pins the
 * exact upstream commit this port was last synced against; `diff-upstream.ts`
 * (run on a schedule in CI) compares that pin against upstream's latest
 * commit to detect when a manual port is needed.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SUBMODULE = join(__dirname, "..", "upstream", "langchain-cloudflare");

if (!existsSync(SUBMODULE) || readdirSync(SUBMODULE).length === 0) {
  console.error(
    "upstream submodule is not checked out.\nRun: git submodule update --init --recursive",
  );
  process.exit(1);
}

console.log("upstream/langchain-cloudflare submodule is present.");
