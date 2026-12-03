import { describe, it, expect, vi } from "vitest";
import {
  CloudflareVectorizeBaseStore,
  CloudflareAISearchRetriever,
  CloudflareBrowserRunLoader,
} from "../src/index.js";
describe("remaining public helper contracts", () => {
  it("provisions a missing Vectorize index once and reuses that configured store", async () => {
    const request = vi.fn(async (url: string, init?: RequestInit) =>
      Response.json({ result: !init?.method ? [] : { name: "memory" } }),
    );
    const store = await CloudflareVectorizeBaseStore.withCloudflareEmbeddings({
      ai: { binding: { run: vi.fn() } },
      vectorize: {
        accountId: "a",
        apiToken: "t",
        indexName: "memory",
        fetch: request,
      },
      embeddingModel: "@cf/baai/bge-small-en-v1.5",
    });
    expect(store.vectorstore.options.indexName).toBe("memory");
    expect(
      JSON.parse((request.mock.calls[1] as any)[1].body).config.dimensions,
    ).toBe(384);
    expect(
      CloudflareVectorizeBaseStore.checkIndexExists(
        [{ name: "memory" }],
        "memory",
      ),
    ).toEqual([true, { name: "memory" }]);
  });
  it("does not recreate an existing Vectorize index", async () => {
    const request = vi.fn(async () =>
      Response.json({ result: [{ name: "memory" }] }),
    );
    await CloudflareVectorizeBaseStore.withCloudflareEmbeddings({
      ai: { binding: { run: vi.fn() } },
      vectorize: {
        accountId: "a",
        apiToken: "t",
        indexName: "memory",
        fetch: request,
      },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("supports per-search AI Search result limits and guards noninteger counts", async () => {
    const search = vi.fn(async () => ({ chunks: [] }));
    const retriever = new CloudflareAISearchRetriever({
      binding: { search },
      k: 20,
    });
    await retriever.search("q", { k: 2 });
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        ai_search_options: { retrieval: { max_num_results: 2 } },
      }),
    );
    await expect(retriever.search("q", { k: NaN })).rejects.toThrow("integer");
  });
  it("bounds Browser Run response parsing even when binding body reads hang", async () => {
    const response = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: null,
      json: () => new Promise<unknown>(() => {}),
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    const loader = new CloudflareBrowserRunLoader({
      binding: { quickAction: async () => response },
      urls: ["https://example.com"],
      requestTimeoutMs: 5,
    });
    await expect(loader.load()).rejects.toThrow();
  });
});
