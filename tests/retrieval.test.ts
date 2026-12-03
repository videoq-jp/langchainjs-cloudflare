import { describe, it, expect, vi } from "vitest";
import { Document } from "@langchain/core/documents";
import {
  CloudflareAISearchRetriever,
  CloudflareWorkersAIReranker,
  CloudflareD1Client,
} from "../src/index.js";
describe("retrieval integrations", () => {
  it("deep merges AI Search options and protects citation metadata", async () => {
    const search = vi.fn(async () => ({
      chunks: [
        {
          id: "chunk",
          text: "evidence",
          score: 0.8,
          item: { key: "docs/file", metadata: { score: -1, tag: "yes" } },
        },
      ],
    }));
    const retriever = new CloudflareAISearchRetriever({
      binding: { search },
      k: 100,
      filters: { tag: "yes" },
      rewriteQuery: false,
      aiSearchOptions: { retrieval: { match_threshold: 0.5 } },
    });
    expect((await retriever.invoke("question"))[0]).toMatchObject({
      pageContent: "evidence",
      metadata: { score: 0.8, tag: "yes", filename: "docs/file" },
    });
    expect(search).toHaveBeenCalledWith({
      query: "question",
      ai_search_options: {
        retrieval: {
          max_num_results: 50,
          filters: { tag: "yes" },
          match_threshold: 0.5,
        },
        query_rewrite: { enabled: false },
      },
    });
  });
  it("uses namespace-scoped AI Search REST endpoint", async () => {
    const request = vi.fn(async () =>
      Response.json({ result: { chunks: [] } }),
    );
    await new CloudflareAISearchRetriever({
      accountId: "acct",
      apiToken: "token",
      instanceName: "instance",
      namespace: "tenant",
      fetch: request,
    }).invoke("q");
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining(
        "/ai-search/namespaces/tenant/instances/instance/search",
      ),
      expect.anything(),
    );
  });
  it("reranks by descending score without mutating original documents", async () => {
    const run = vi.fn(async () => ({
      response: [
        { id: 0, score: 0.1 },
        { id: 1, score: 0.9 },
      ],
    }));
    const documents = [
      new Document({ pageContent: "a", metadata: { tag: "a" } }),
      new Document({ pageContent: "b", metadata: { tag: "b" } }),
    ];
    const model = new CloudflareWorkersAIReranker({
      binding: { run },
      rejectIfBusy: true,
    });
    const results = await model.rerank("q", documents, {
      returnDocuments: true,
    });
    expect(results[0]).toMatchObject({ index: 1, score: 0.9, text: "b" });
    expect((await model.compressDocuments(documents, "q"))[0].metadata).toEqual(
      { tag: "b", relevance_score: 0.9 },
    );
    expect(documents[1].metadata).toEqual({ tag: "b" });
    expect(run).toHaveBeenCalledWith(
      "@cf/baai/bge-reranker-base",
      { query: "q", contexts: [{ text: "a" }, { text: "b" }] },
      expect.objectContaining({ rejectIfBusy: true }),
    );
  });
  it("sends the documented D1 REST batch envelope", async () => {
    const request = vi.fn(async () =>
      Response.json({
        success: true,
        result: [{ success: true, results: [{ value: 1 }] }],
      }),
    );
    const d1 = new CloudflareD1Client({
      accountId: "a",
      apiToken: "t",
      databaseId: "d",
      fetch: request,
    });
    expect(await d1.query("SELECT ? AS value", [1])).toEqual([{ value: 1 }]);
    expect(JSON.parse((request.mock.calls[0] as any)[1].body)).toEqual({
      batch: [{ sql: "SELECT ? AS value", params: [1] }],
    });
  });
});
