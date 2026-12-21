import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const result = await build({
  entryPoints: ["tests/workers/entry.ts"],
  bundle: true,
  write: false,
  platform: "neutral",
  mainFields: ["browser", "module", "main"],
  format: "esm",
  conditions: ["workerd", "browser", "import"],
  external: ["node:*", "cloudflare:*"],
  target: "es2022",
});
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "main",
        compatibilityDate: "2026-07-01",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modules: {
            "index.js": { type: "esm", contents: result.outputFiles[0].text },
          },
        },
        env: {
          DB: { type: "d1", name: "test-db" },
          AI: { type: "worker", worker: "services", exportName: "AIService" },
          VECTORIZE: {
            type: "worker",
            worker: "services",
            exportName: "VectorService",
          },
          BROWSER: {
            type: "worker",
            worker: "services",
            exportName: "BrowserService",
          },
        },
      },
    },
    {
      config: {
        name: "services",
        compatibilityDate: "2026-07-01",
        manifest: {
          mainModule: "index.js",
          modules: {
            "index.js": {
              type: "esm",
              contents: readFileSync("tests/workers/services.js", "utf8"),
            },
          },
        },
      },
    },
  ],
});
try {
  const response = await mf.dispatchFetch("https://test/");
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const data = JSON.parse(text);
  assert.deepEqual(data, {
    vector: [0.1, 0.2],
    answer: { answer: "native" },
    text: "worker text",
    memory: { text: "remember" },
    markdown: "# Workers",
    interrupt: "increment?",
  });
  const resumed = await mf.dispatchFetch("https://test/?phase=resume");
  const resumedText = await resumed.text();
  assert.equal(resumed.status, 200, resumedText);
  assert.equal(JSON.parse(resumedText).value, 15);
  console.log(
    "workerd: native AI/Vectorize/Browser RPC, real D1 text storage, memory and LangGraph interrupt/resume passed.",
  );
} finally {
  await mf.dispose();
}
