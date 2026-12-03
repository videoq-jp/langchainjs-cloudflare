import { AsyncLocalStorage } from "node:async_hooks";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import {
  Annotation,
  StateGraph,
  START,
  END,
  interrupt,
  Command,
} from "@langchain/langgraph";
import {
  ChatCloudflareWorkersAI,
  CloudflareWorkersAIEmbeddings,
  CloudflareVectorize,
  CloudflareD1Saver,
  CloudflareBrowserRunLoader,
  CloudflareVectorizeBaseStore,
} from "../../src/index.js";
AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
  new AsyncLocalStorage(),
);
const State = Annotation.Root({ value: Annotation<number> });
export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const phase = new URL(request.url).searchParams.get("phase");
    const saver = new CloudflareD1Saver({ binding: env.DB });
    const graph = new StateGraph(State)
      .addNode("approval", (state) => ({
        value: state.value + interrupt<number>("increment?"),
      }))
      .addEdge(START, "approval")
      .addEdge("approval", END)
      .compile({ checkpointer: saver });
    if (phase === "resume") {
      const result = await graph.invoke(new Command({ resume: 5 }), {
        configurable: { thread_id: "workerd" },
      });
      return Response.json({ value: result.value });
    }
    const embeddings = new CloudflareWorkersAIEmbeddings({
      binding: env.AI,
      model: "@cf/google/embeddinggemma-2",
      dimensions: 2,
      maxRetries: 0,
    });
    const vector = await embeddings.embedQuery("hello");
    const model = new ChatCloudflareWorkersAI({
      binding: env.AI,
      model: "@cf/google/gemma-4",
      maxRetries: 0,
    });
    const answer = await model
      .withStructuredOutput({
        type: "object",
        properties: { answer: { type: "string" } },
        required: ["answer"],
      })
      .invoke("question");
    const store = new CloudflareVectorize(embeddings, {
      binding: env.VECTORIZE,
      d1: { binding: env.DB },
      tableName: "worker_documents",
    });
    await store.addTexts(["worker text"], [{ tag: "yes" }], {
      ids: ["doc"],
      upsert: true,
    });
    const found = await store.similaritySearch("q", 1, {
      returnMetadata: "all",
    });
    const memory = new CloudflareVectorizeBaseStore(store);
    await memory.put(["memory"], "key", { text: "remember" });
    const item = await memory.get(["memory"], "key");
    const docs = await new CloudflareBrowserRunLoader({
      binding: env.BROWSER,
      urls: ["https://example.com"],
    }).load();
    const interrupted = await graph.invoke(
      { value: 10 },
      { configurable: { thread_id: "workerd" } },
    );
    return Response.json({
      vector,
      answer,
      text: found[0].pageContent,
      memory: item?.value,
      markdown: docs[0].pageContent,
      interrupt: interrupted.__interrupt__?.[0].value,
    });
  },
};
