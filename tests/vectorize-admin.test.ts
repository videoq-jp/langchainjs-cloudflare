import { describe, it, expect, vi } from "vitest";
import { CloudflareVectorize } from "../src/index.js";
import { sqliteBinding } from "./helpers/d1.js";
import { vectors } from "./helpers/vectorize.js";
const embeddings = {
  embedQuery: async () => [1, 2],
  embedDocuments: async (texts: string[]) => texts.map(() => [1, 2]),
};
describe("Vectorize administration contracts", () => {
  it("creates and drops accompanying D1 storage and waits for readiness", async () => {
    const request = vi.fn(async (url: string) =>
      Response.json({
        success: true,
        result: url.endsWith("/info") ? { dimensions: 2 } : { name: "index" },
      }),
    );
    const store = new CloudflareVectorize(embeddings, {
      accountId: "a",
      apiToken: "t",
      indexName: "index",
      fetch: request,
      d1: { binding: sqliteBinding() },
    });
    await store.createIndex({ dimensions: 2, wait: true });
    await store.d1UpsertTexts([{ id: "id", text: "hello" }]);
    expect((await store.d1GetByIds(["id"]))[0].text).toBe("hello");
    expect((request.mock.calls[0] as any)[1].body).toBe(
      JSON.stringify({
        name: "index",
        config: { dimensions: 2, metric: "cosine" },
      }),
    );
    await store.deleteIndex();
    await expect(store.d1GetByIds(["id"])).rejects.toThrow();
  });
  it("maps metadata management bodies and unwraps metadataIndexes", async () => {
    const request = vi.fn(async (url: string) =>
      Response.json({
        result: url.endsWith("/list")
          ? { metadataIndexes: [{ propertyName: "tag", indexType: "string" }] }
          : url.endsWith("/info")
            ? { processedUpToMutation: "m" }
            : { mutationId: "m" },
      }),
    );
    const store = new CloudflareVectorize(embeddings, {
      accountId: "a",
      apiToken: "t",
      indexName: "index",
      fetch: request,
    });
    await store.createMetadataIndex("tag", "string", { wait: true });
    expect(await store.listMetadataIndexes()).toEqual([
      { propertyName: "tag", indexType: "string" },
    ]);
    await store.deleteMetadataIndex("tag", { wait: true });
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("metadata_index/create"),
        expect.stringContaining("metadata_index/delete"),
      ]),
    );
  });
  it("requires REST identity for management and never constructs an undefined index path", async () => {
    const binding = vectors();
    await expect(
      new CloudflareVectorize(embeddings, { binding }).getIndex(),
    ).rejects.toThrow("credentials");
    const request = vi.fn();
    const store = new CloudflareVectorize(embeddings, {
      binding,
      accountId: "a",
      apiToken: "t",
      fetch: request,
    });
    await expect(store.getIndex()).rejects.toThrow("indexName");
    await expect(store.createIndex({ dimensions: 2 })).rejects.toThrow(
      "indexName",
    );
    expect(request).not.toHaveBeenCalled();
  });
});
