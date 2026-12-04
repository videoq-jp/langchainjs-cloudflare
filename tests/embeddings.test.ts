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
  it.each([false, true])(
    "reads Gemma batches from binding results (raw Response=%s)",
    async (raw) => {
      const run = vi.fn(
        async (_model: string, input: Record<string, unknown>) => {
          const texts = input.input as string[];
          const payload = {
            data: texts.map((text, index) => ({
              index,
              embedding: [Number(text), 1],
            })),
            usage: { total_tokens: 3 },
          };
          return raw ? Response.json(payload) : payload;
        },
      );
      const model = new CloudflareWorkersAIEmbeddings({
        model: "@cf/google/embeddinggemma-2",
        binding: { run },
        dimensions: 2,
        batchSize: 2,
        maxRetries: 0,
      });
      expect(await model.embedDocuments(["1", "2", "3"])).toEqual([
        [1, 1],
        [2, 1],
        [3, 1],
      ]);
      expect(await model.embedQuery("4")).toEqual([4, 1]);
      expect(run.mock.calls[0][1]).toEqual({
        input: ["1", "2"],
        encoding_format: "float",
        dimensions: 2,
      });
    },
  );
  it("accepts legacy raw binding embedding objects and lists", async () => {
    for (const payload of [{ data: [[1, 2]] }, [[1, 2]]]) {
      const model = new CloudflareWorkersAIEmbeddings({
        binding: { run: async () => Response.json(payload) },
        maxRetries: 0,
      });
      expect(await model.embedQuery("q")).toEqual([1, 2]);
    }
  });
  it("uses Gemma input and result formats over REST", async () => {
    const request = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({
        success: true,
        result: { data: [{ index: 0, embedding: [1, 2] }] },
      }),
    );
    const model = new CloudflareWorkersAIEmbeddings({
      model: "@cf/google/embeddinggemma-2",
      accountId: "acct",
      apiToken: "token",
      dimensions: 2,
      fetch: request,
    });
    expect(
      await model.embedQuery("task: search result | query: shoes"),
    ).toEqual([1, 2]);
    expect(JSON.parse(request.mock.calls[0][1]?.body as string)).toEqual({
      input: ["task: search result | query: shoes"],
      encoding_format: "float",
      dimensions: 2,
    });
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
  it.each([400, 429, 500])(
    "propagates raw binding HTTP %s errors without treating them as vectors",
    async (status) => {
      const run = vi.fn(async () =>
        Response.json(
          { errors: [{ message: "synthetic failure" }] },
          { status },
        ),
      );
      const model = new CloudflareWorkersAIEmbeddings({
        model: "@cf/google/embeddinggemma-2",
        binding: { run },
        maxRetries: 0,
      });
      await expect(model.embedQuery("q")).rejects.toMatchObject({
        name: "CloudflareAPIError",
        status,
      });
      expect(run).toHaveBeenCalledOnce();
    },
  );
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
