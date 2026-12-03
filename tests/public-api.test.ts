import { describe, it, expect } from "vitest";
import * as api from "../src/index.js";
const classes = [
  "ChatCloudflareWorkersAI",
  "CloudflareWorkersAIEmbeddings",
  "CloudflareVectorize",
  "CloudflareWorkersAIReranker",
  "CloudflareAISearchRetriever",
  "CloudflareBrowserRunLoader",
  "CloudflareBrowserRunTool",
  "CloudflareWorkersAIDecisionModel",
  "CloudflareWorkersAIExtractionModel",
  "CloudflareD1Saver",
  "AsyncCloudflareD1Saver",
  "WorkerCloudflareD1Saver",
  "CloudflareVectorizeBaseStore",
] as const;
describe("public integration surface", () => {
  for (const name of classes)
    it("exports " + name, () => {
      expect(typeof api[name]).toBe("function");
    });
  it("maps Python sync/async/worker savers to the same Promise implementation", () => {
    expect(api.CloudflareD1Saver).toBe(api.AsyncCloudflareD1Saver);
    expect(api.CloudflareD1Saver).toBe(api.WorkerCloudflareD1Saver);
  });
});
