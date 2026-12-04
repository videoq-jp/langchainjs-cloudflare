/** Verify the packed artifact from a clean consumer, without source/upstream files. */
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const root = process.cwd();
const directory = mkdtempSync(
  join(tmpdir(), "langchainjs-cloudflare-package-"),
);
function run(command: string, args: string[], cwd = directory) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
try {
  const packResult = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", directory], root),
  );
  const packageName = "@videoq-jp/langchainjs-cloudflare";
  const packed = Array.isArray(packResult)
    ? packResult[0]
    : packResult[packageName];
  if (
    packed.files.some(
      (file: { path: string }) =>
        file.path.startsWith("upstream/") || file.path.startsWith("src/"),
    )
  )
    throw new Error("Source or upstream leaked into package");
  const packedReadme = run("tar", [
    "-xOf",
    join(directory, packed.filename),
    "package/README.md",
  ]);
  const installation = packedReadme
    .split("## Installation")[1]
    ?.split("\n## ")[0];
  if (
    !installation?.includes(
      "npm install @videoq-jp/langchainjs-cloudflare @langchain/core @langchain/langgraph-checkpoint",
    ) ||
    /npm install \.\/|publication is pending|not yet published/i.test(
      installation,
    )
  )
    throw new Error(
      "Packed README must describe installation from the public npm registry",
    );
  for (const guide of [
    "API.md",
    "TYPESCRIPT.md",
    "RELEASING.md",
    "PUBLISH-RECOVERY.md",
  ])
    if (
      !packed.files.some(
        (file: { path: string }) => file.path === `docs/${guide}`,
      )
    )
      throw new Error(`Packed README documentation missing: ${guide}`);
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    join(directory, packed.filename),
  ]);
  const smoke = `const { CloudflareWorkersAIEmbeddings, ChatCloudflareWorkersAI, CloudflareVectorize } = lib;
    if (!CloudflareVectorize || !ChatCloudflareWorkersAI) throw new Error('Missing exports');
    const result = await new CloudflareWorkersAIEmbeddings({ binding: {run: async () => ({data:[[1,2]]})} }).embedQuery('q');
    if (result.join(',') !== '1,2') throw new Error('Invalid packed runtime');`;
  writeFileSync(
    join(directory, "esm.mjs"),
    `import * as lib from '@videoq-jp/langchainjs-cloudflare';\n${smoke}`,
  );
  writeFileSync(
    join(directory, "cjs.cjs"),
    `const lib = require('@videoq-jp/langchainjs-cloudflare');\n(async () => {${smoke}})().catch(error=>{console.error(error);process.exit(1)});`,
  );
  for (const file of ["esm.mjs", "cjs.cjs"]) {
    if (process.env.PACKAGE_NODE_VERSION)
      run("npm", [
        "exec",
        "--yes",
        `--package=node@${process.env.PACKAGE_NODE_VERSION}`,
        "--",
        "node",
        file,
      ]);
    else run(process.execPath, [file]);
  }
  const declaration = `import { CloudflareWorkersAIEmbeddings } from '@videoq-jp/langchainjs-cloudflare';\nconst model = new CloudflareWorkersAIEmbeddings({binding:{run:async()=>({data:[[1]]})}});\nconst result: Promise<number[]> = model.embedQuery('q');\nvoid result;`;
  for (const extension of ["mts", "cts"])
    writeFileSync(join(directory, "consumer." + extension), declaration);
  const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
  run(process.execPath, [
    tsc,
    "--noEmit",
    "--strict",
    "--lib",
    "ES2022,DOM,ESNext.Disposable",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--target",
    "ES2022",
    "consumer.mts",
    "consumer.cts",
  ]);
  const license = readFileSync(
    join(directory, "node_modules/@videoq-jp/langchainjs-cloudflare/LICENSE"),
    "utf8",
  );
  if (!license.includes("LangChain, Inc."))
    throw new Error("Missing upstream license notice");
  console.log(
    "Packed ESM/CJS runtime, NodeNext consumer declarations and license checks passed.",
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
