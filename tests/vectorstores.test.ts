import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { Document } from "@langchain/core/documents";
import {
  CloudflareVectorize,
  type VectorizeBinding,
  type VectorizeVector,
  type D1Binding,
  type D1Statement,
  CloudflareD1Client,
} from "../src/index.js";
const embeddings = {
  embedDocuments: async (texts: string[]) => texts.map(() => [1, 2]),
  embedQuery: async () => [1, 2],
};
function sqliteBinding(): D1Binding {
  const db = new DatabaseSync(":memory:");
  class Statement implements D1Statement {
    values: any[] = [];
    constructor(readonly sql: string) {}
    bind(...values: any[]) {
      this.values = values;
      return this;
    }
    async all<T>() {
      const statement = db.prepare(this.sql);
      const rows = statement.all(...this.values) as T[];
      return { success: true, results: rows };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    batch: async <T>(statements: D1Statement[]) => {
      db.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements)
          result.push(await statement.all<T>());
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
function vectors(): VectorizeBinding {
  const rows = new Map<string, VectorizeVector>();
  return {
    insert: vi.fn(async (records) => {
      for (const row of records) rows.set(row.id, row);
      return { mutationId: "m1" };
    }),
    upsert: vi.fn(async (records) => {
      for (const row of records) rows.set(row.id, row);
      return { mutationId: "m1" };
    }),
    query: vi.fn(async (_vector, options) => ({
      matches: [...rows.values()]
        .filter(
          (row) => !options.namespace || row.namespace === options.namespace,
        )
        .slice(0, options.topK)
        .map((row) => ({ ...row, score: 0.9 })),
    })),
    getByIds: async (ids) =>
      ids.flatMap((id) => (rows.has(id) ? [rows.get(id)!] : [])),
    deleteByIds: async (ids) => {
      for (const id of ids) rows.delete(id);
      return { mutationId: "m1" };
    },
    describe: async () => ({ dimensions: 2, processedUpToMutation: "m1" }),
  };
}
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
