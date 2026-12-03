import { describe, expect, it, vi } from "vitest";
import { CloudflareWorkersAIEmbeddings } from "../src/index.js";
describe("upstream embeddings contract", () => {
  it("batches legacy text inputs and preserves order", async () => {
    const run = vi.fn(async (_model, input) => ({
      data: input.text.map((_: string, index: number) => [index, 1]),
    }));
    const model = new CloudflareWorkersAIEmbeddings({
      binding: { run },
      batchSize: 2,
    });
    expect(await model.embedDocuments(["a\nb", "c", "d"])).toEqual([
      [0, 1],
      [1, 1],
      [0, 1],
    ]);
    expect(run.mock.calls[0][1]).toEqual({ text: ["a b", "c"] });
  });
  it("uses native Gemma input format and binding capacity options", async () => {
    const run = vi.fn(async () => ({
      data: [{ index: 0, embedding: [0.1, 0.2] }],
    }));
    const model = new CloudflareWorkersAIEmbeddings({
      binding: { run },
      model: "@cf/google/embeddinggemma-2",
      dimensions: 2,
      rejectIfBusy: true,
    });
    expect(await model.embedQuery("query")).toEqual([0.1, 0.2]);
    expect(run).toHaveBeenCalledWith(
      "@cf/google/embeddinggemma-2",
      { input: ["query"], encoding_format: "float", dimensions: 2 },
      { rejectIfBusy: true },
    );
  });
  it("supports REST credentials and AI Gateway", async () => {
    const request = vi.fn(async () =>
      Response.json({ success: true, result: { data: [[1, 2]] } }),
    );
    const model = new CloudflareWorkersAIEmbeddings({
      accountId: "account",
      apiToken: "secret",
      aiGateway: "gateway",
      fetch: request,
    });
    expect(await model.embedQuery("q")).toEqual([1, 2]);
    expect(request.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/accounts/account/ai/run/"),
      ]),
    );
  });
  it("rejects mismatched or nonfinite vectors without silently accepting corrupted data", async () => {
    const model = new CloudflareWorkersAIEmbeddings({
      binding: { run: async () => ({ data: [[NaN]] }) },
      maxRetries: 0,
    });
    await expect(model.embedQuery("q")).rejects.toThrow(
      "Invalid embedding vector",
    );
  });
  it("does not call inference for empty input", async () => {
    const run = vi.fn();
    expect(
      await new CloudflareWorkersAIEmbeddings({
        binding: { run },
      }).embedDocuments([]),
    ).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });
});
