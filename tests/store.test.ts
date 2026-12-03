import { describe, it, expect, vi } from "vitest";
import {
  CloudflareVectorize,
  CloudflareVectorizeBaseStore,
} from "../src/index.js";
import { vectors } from "./helpers/vectorize.js";
describe("Vectorize LangGraph memory", () => {
  function memory() {
    const embedDocuments = vi.fn(async (texts: string[]) =>
      texts.map(() => [1, 2]),
    );
    return {
      embedDocuments,
      store: new CloudflareVectorizeBaseStore(
        new CloudflareVectorize(
          { embedDocuments, embedQuery: async () => [1, 2] },
          { binding: vectors() },
        ),
      ),
    };
  }
  it("persists values, stable IDs and creation timestamps across updates", async () => {
    const { store } = memory();
    await store.put(["memories", "1"], "key", { name: "a", score: 1 });
    const first = await store.get(["memories", "1"], "key");
    expect(first).toMatchObject({
      namespace: ["memories", "1"],
      key: "key",
      value: { name: "a", score: 1 },
    });
    await store.put(["memories", "1"], "key", { name: "b", score: 2 });
    const second = await store.get(["memories", "1"], "key");
    expect(second!.value.name).toBe("b");
    expect(second!.createdAt).toEqual(first!.createdAt);
    await store.delete(["memories", "1"], "key");
    expect(await store.get(["memories", "1"], "key")).toBeNull();
  });
  it("matches namespace labels rather than string prefixes and filters values", async () => {
    const { store } = memory();
    await store.put(["memories", "1"], "a", { score: 2 });
    await store.put(["memories", "12"], "b", { score: 3 });
    expect(
      (
        await store.search(["memories", "1"], {
          query: "q",
          filter: { score: { $gte: 2 } },
        })
      ).map((item) => item.key),
    ).toEqual(["a"]);
    expect(
      await store.search(["memories", "1"], {
        query: "q",
        filter: { score: { $gt: 2 } },
      }),
    ).toEqual([]);
    expect(
      (await store.search([], { query: "q" })).map((item) => item.key),
    ).toEqual(["a", "b"]);
  });
  it("supports ordered batch writes and nested indexed paths", async () => {
    const { store, embedDocuments } = memory();
    const results = await store.batch([
      {
        namespace: ["n"],
        key: "a",
        value: { nested: { text: "only this" } },
        index: ["nested.text"],
      },
      { namespace: ["n"], key: "a" },
    ]);
    expect(results[1]).toMatchObject({
      value: { nested: { text: "only this" } },
    });
    expect(embedDocuments).toHaveBeenCalledWith(["only this"]);
    expect(await store.listNamespaces()).toEqual([]);
  });
  it("keeps namespace labels and key delimiters collision-free", async () => {
    const { store } = memory();
    expect(await store.generateVectorId(["a/b"], "k")).not.toBe(
      await store.generateVectorId(["a", "b"], "k"),
    );
    expect(await store.generateVectorId(["a:b"], "c")).not.toBe(
      await store.generateVectorId(["a"], "b:c"),
    );
    await store.put(["a/b"], "k", { value: 1 });
    expect((await store.get(["a/b"], "k"))?.namespace).toEqual(["a/b"]);
  });
});
