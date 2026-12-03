import type {
  Ai,
  BrowserRun,
  AiSearchInstance,
} from "@cloudflare/workers-types";
import {
  CloudflareWorkersAIDecisionModel,
  CloudflareWorkersAIExtractionModel,
  CloudflareWorkersAIReranker,
  CloudflareAISearchRetriever,
  CloudflareBrowserRunLoader,
  CloudflareBrowserRunTool,
} from "@videoq-jp/langchainjs-cloudflare";
/** Call explicitly from a Worker request. These functions call real services. */
export async function extractInvoice(ai: Ai, text: string) {
  const extraction = new CloudflareWorkersAIExtractionModel({ binding: ai });
  const decision = new CloudflareWorkersAIDecisionModel({
    binding: ai,
    extractionModel: extraction,
  });
  return decision
    .withStructuredOutput({
      type: "object",
      properties: { total: { type: "number" }, urgent: { type: "boolean" } },
      required: ["total", "urgent"],
    })
    .invoke(text);
}
export async function retrieveAndRerank(
  ai: Ai,
  search: AiSearchInstance,
  question: string,
) {
  const documents = await new CloudflareAISearchRetriever({
    binding: search,
    k: 10,
    retrievalType: "hybrid",
  }).invoke(question);
  return new CloudflareWorkersAIReranker({ binding: ai }).compressDocuments(
    documents,
    question,
    { topK: 3 },
  );
}
export async function readPage(browser: BrowserRun, url: string) {
  return new CloudflareBrowserRunLoader({
    binding: browser,
    urls: [url],
    mode: "markdown",
  }).load();
}
export function browserTool(browser: BrowserRun) {
  return new CloudflareBrowserRunTool({ binding: browser, mode: "links" });
}
