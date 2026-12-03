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
      name: "main",
      modules: true,
      script: result.outputFiles[0].text,
      compatibilityDate: "2026-07-01",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: { DB: "test-db" },
      serviceBindings: {
        AI: { name: "services", entrypoint: "AIService" },
        VECTORIZE: { name: "services", entrypoint: "VectorService" },
        BROWSER: { name: "services", entrypoint: "BrowserService" },
      },
    },
    {
      name: "services",
      modules: true,
      script: readFileSync("tests/workers/services.js", "utf8"),
      compatibilityDate: "2026-07-01",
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
