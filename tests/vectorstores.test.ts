import { vectors } from "./helpers/vectorize.js";
import { sqliteBinding } from "./helpers/d1.js";
import { describe, expect, it, vi } from "vitest";
import { Document } from "@langchain/core/documents";
import {
  CloudflareVectorize,
  CloudflareD1Client,
  type VectorizeSearchOptions,
} from "../src/index.js";
const embeddings = {
  embedDocuments: async (texts: string[]) => texts.map(() => [1, 2]),
  embedQuery: async () => [1, 2],
};
describe("Vectorize V2 and D1", () => {
  it("roundtrips text, metadata and namespaced vectors through D1 SQL", async () => {
    const binding = vectors();
    const store = new CloudflareVectorize(embeddings, {
      binding,
      d1: { binding: sqliteBinding() },
    });
    await store.addDocuments(
      [new Document({ pageContent: "hello", metadata: { tags: ["a", "b"] } })],
      { ids: ["id1"], namespaces: ["ns"], wait: true },
    );
    const found = await store.similaritySearchWithScore("q", 4, {
      namespace: "ns",
      returnMetadata: "all",
    });
    expect(found[0][0]).toMatchObject({
      id: "id1",
      pageContent: "hello",
      metadata: { tags: ["a", "b"], _namespace: "ns" },
    });
    expect(found[0][1]).toBe(0.9);
    expect(binding.query).toHaveBeenCalledWith(
      [1, 2],
      expect.objectContaining({ returnMetadata: "all", topK: 4 }),
    );
    expect(
      (await store.d1MetadataQuery({ tags: ["b"] })).map((row) => row.id),
    ).toEqual(["id1"]);
    expect((await store.getByIds(["id1"]))[0].pageContent).toBe("hello");
    await store.addTexts(["updated"], [{}], { ids: ["id1"], upsert: true });
    expect((await store.getByIds(["id1"]))[0].pageContent).toBe("updated");
    await store.delete({ ids: ["id1"] });
    expect(await store.getByIds(["id1"])).toEqual([]);
    expect(await store.d1GetByIds(["id1"])).toEqual([]);
  });
  it("writes NDJSON for REST and queries the V2 endpoint", async () => {
    const request = vi.fn(async (url: string, init?: RequestInit) =>
      Response.json({
        success: true,
        result: url.endsWith("/query")
          ? { matches: [{ id: "x", score: 0.8, metadata: { tag: "yes" } }] }
          : { mutationId: "m" },
      }),
    );
    const store = new CloudflareVectorize(embeddings, {
      accountId: "acct",
      apiToken: "token",
      indexName: "index",
      fetch: request,
    });
    await store.addTexts(["hello"], [{ tag: "yes" }], {
      ids: ["x"],
      upsert: true,
    });
    const [url, init] = request.mock.calls[0];
    expect(url).toContain("/vectorize/v2/indexes/index/upsert");
    expect(new Headers(init?.headers).get("content-type")).toBe(
      "application/x-ndjson",
    );
    expect(JSON.parse(init!.body as string)).toMatchObject({
      id: "x",
      values: [1, 2],
    });
    expect((await store.similaritySearch("q", 2))[0].metadata).toEqual({
      tag: "yes",
    });
  });
  it.each(["binding", "rest"] as const)(
    "preserves V2 candidate budgets through %s",
    async (mode) => {
      const binding = vectors();
      const request = vi.fn(async (_url: string, _init?: RequestInit) =>
        Response.json({ success: true, result: { matches: [] } }),
      );
      const store = new CloudflareVectorize(
        embeddings,
        mode === "binding"
          ? { binding }
          : {
              accountId: "acct",
              apiToken: "token",
              indexName: "index",
              fetch: request,
            },
      );
      const cases: [VectorizeSearchOptions, number][] = [
        [{ returnMetadata: "all" }, 50],
        [{ returnMetadata: "indexed" }, 50],
        [{ returnValues: true }, 50],
        [{ returnMetadata: "none", returnValues: true }, 50],
        [{ returnMetadata: "none" }, 100],
        [{}, 100],
      ];
      for (const [options, maximum] of cases) {
        for (const k of [1, 20, 50, 51, 100]) {
          await store.similaritySearchVectorWithScore([1, 2], k, options);
          const actual =
            mode === "binding"
              ? vi.mocked(binding.query).mock.lastCall?.[1]
              : JSON.parse(request.mock.lastCall?.[1]?.body as string);
          expect(actual).toMatchObject({
            topK: Math.min(k, maximum),
            returnMetadata: options.returnMetadata ?? "none",
            returnValues: options.returnValues ?? false,
          });
        }
      }
      for (const k of [0, 101, 1.5, NaN])
        await expect(
          store.similaritySearchVectorWithScore([1, 2], k),
        ).rejects.toThrow("k must be an integer");
    },
  );
  it("rejects dangerous identifiers, mismatched IDs and duplicate IDs", async () => {
    expect(
      () =>
        new CloudflareVectorize(embeddings, {
          binding: vectors(),
          tableName: "x; DROP TABLE x",
        }),
    ).toThrow("identifier");
    const store = new CloudflareVectorize(embeddings, { binding: vectors() });
    await expect(store.addTexts(["a"], [], { ids: [] })).rejects.toThrow(
      "count",
    );
    await expect(
      store.addTexts(["a", "b"], [], { ids: ["x", "x"] }),
    ).rejects.toThrow("unique");
  });
  it("waits for the exact mutation and bounds polling", async () => {
    const binding = vectors();
    binding.describe = async () => ({ processedUpToMutation: "zzz" });
    const store = new CloudflareVectorize(embeddings, {
      binding,
      maxWaitMs: 5,
      pollIntervalMs: 1,
    });
    await expect(store.waitForMutation("aaa")).rejects.toThrow("Timed out");
  });
  it("detects failed D1 REST batches", async () => {
    const client = new CloudflareD1Client({
      databaseId: "db",
      accountId: "acct",
      apiToken: "token",
      fetch: async () =>
        Response.json({
          success: true,
          result: [{ success: false, error: "bad SQL" }],
        }),
    });
    await expect(client.query("bad")).rejects.toThrow("D1 query failed");
  });
});
