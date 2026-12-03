/** No deployment happens by importing this module. Configure AI, VECTORIZE and DB bindings. */
import { AsyncLocalStorage } from "node:async_hooks";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import type { Ai, D1Database, Vectorize } from "@cloudflare/workers-types";
import {
  ChatCloudflareWorkersAI,
  CloudflareWorkersAIEmbeddings,
  CloudflareVectorize,
  CloudflareD1Saver,
} from "@videoq-jp/langchainjs-cloudflare";
AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
  new AsyncLocalStorage(),
);
interface Env {
  AI: Ai;
  DB: D1Database;
  VECTORIZE: Vectorize;
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const model = new ChatCloudflareWorkersAI({
      binding: env.AI,
      model: "@cf/google/gemma-4-26b-a4b-it",
      maxRetries: 0,
    });
    const embeddings = new CloudflareWorkersAIEmbeddings({
      binding: env.AI,
      model: "@cf/google/embeddinggemma-2",
      dimensions: 768,
      maxRetries: 0,
    });
    const vectors = new CloudflareVectorize(embeddings, {
      binding: env.VECTORIZE,
      d1: { binding: env.DB },
      tableName: "documents",
    });
    const url = new URL(request.url);
    if (url.pathname === "/search") {
      const results = await vectors.similaritySearch(
        url.searchParams.get("q") ?? "",
        4,
        { returnMetadata: "all" },
      );
      return Response.json(results);
    }
    if (url.pathname === "/ask") {
      const answer = await model
        .withStructuredOutput({
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
          additionalProperties: false,
        })
        .invoke(url.searchParams.get("q") ?? "What is vector search?");
      return Response.json(answer);
    }
    const saver = new CloudflareD1Saver({ binding: env.DB });
    await saver.setup();
    return Response.json({ ready: true });
  },
};
