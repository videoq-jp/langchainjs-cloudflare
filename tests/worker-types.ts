import type { Ai, D1Database, Vectorize } from "@cloudflare/workers-types";
import {
  CloudflareWorkersAIEmbeddings,
  ChatCloudflareWorkersAI,
  CloudflareD1Saver,
  CloudflareVectorize,
  CloudflareBrowserRunLoader,
} from "../src/index.js";
declare const ai: Ai;
declare const db: D1Database;
declare const vectors: Vectorize;
const embeddings = new CloudflareWorkersAIEmbeddings({ binding: ai });
new ChatCloudflareWorkersAI({ model: "@cf/google/gemma-4", binding: ai });
new CloudflareD1Saver({ binding: db });
new CloudflareVectorize(embeddings, { binding: vectors, d1: { binding: db } });
import type { BrowserRun } from "@cloudflare/workers-types";
declare const browser: BrowserRun;
new CloudflareBrowserRunLoader({
  binding: browser,
  urls: ["https://example.com"],
});

import type { AiSearchInstance } from "@cloudflare/workers-types";
import { CloudflareAISearchRetriever } from "../src/index.js";
declare const search: AiSearchInstance;
new CloudflareAISearchRetriever({ binding: search });
