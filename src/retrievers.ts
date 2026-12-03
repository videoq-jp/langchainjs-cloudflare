import { withAbort } from "./async.js";
import {
  BaseRetriever,
  type BaseRetrieverInput,
} from "@langchain/core/retrievers";
import { Document } from "@langchain/core/documents";
import { CloudflareRESTClient, type CloudflareRESTOptions } from "./api.js";
type AnyRecord = Record<string, any>;
export interface AISearchBinding {
  search(input: AnyRecord): Promise<unknown>;
}
export interface CloudflareAISearchRetrieverOptions
  extends BaseRetrieverInput, Partial<CloudflareRESTOptions> {
  binding?: AISearchBinding;
  instanceName?: string;
  namespace?: string;
  k?: number;
  retrievalType?: "vector" | "keyword" | "hybrid";
  matchThreshold?: number;
  filters?: AnyRecord;
  boostBy?: AnyRecord[];
  fusionMethod?: string;
  keywordMatchMode?: string;
  contextExpansion?: number;
  returnOnFailure?: boolean;
  rewriteQuery?: boolean;
  rewriteModel?: string;
  rewritePrompt?: string;
  reranking?: boolean;
  rerankModel?: string;
  rerankMatchThreshold?: number;
  cache?: boolean;
  cacheThreshold?: string;
  aiSearchOptions?: AnyRecord;
}
function defined(record: AnyRecord): AnyRecord {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  );
}
function merge(base: AnyRecord, override: AnyRecord): AnyRecord {
  const result = { ...base };
  for (const [key, value] of Object.entries(override))
    Object.defineProperty(result, key, {
      enumerable: true,
      writable: true,
      configurable: true,
      value:
        value && typeof value === "object" && !Array.isArray(value)
          ? merge(Object.hasOwn(result, key) ? (result[key] ?? {}) : {}, value)
          : value,
    });
  return result;
}
export class CloudflareAISearchRetriever extends BaseRetriever {
  lc_namespace = ["langchainjs_cloudflare", "retrievers"];
  private readonly rest?: CloudflareRESTClient;
  constructor(readonly options: CloudflareAISearchRetrieverOptions) {
    super(options);
    if (!options.binding) {
      if (!options.instanceName || !options.accountId || !options.apiToken)
        throw new Error(
          "AI Search requires binding or REST credentials and instanceName",
        );
      this.rest = new CloudflareRESTClient(options as CloudflareRESTOptions);
    }
  }
  private body(query: string, k = this.options.k ?? 10): AnyRecord {
    if (!Number.isSafeInteger(k))
      throw new Error("AI Search k must be an integer");
    const o = this.options;
    const retrieval = defined({
      max_num_results: Math.max(1, Math.min(k, 50)),
      retrieval_type: o.retrievalType,
      match_threshold: o.matchThreshold,
      filters: o.filters,
      boost_by: o.boostBy,
      fusion_method: o.fusionMethod,
      keyword_match_mode: o.keywordMatchMode,
      context_expansion: o.contextExpansion,
      return_on_failure: o.returnOnFailure,
    });
    const sections = {
      retrieval,
      query_rewrite: defined({
        enabled: o.rewriteQuery,
        model: o.rewriteModel,
        rewrite_prompt: o.rewritePrompt,
      }),
      reranking: defined({
        enabled: o.reranking,
        model: o.rerankModel,
        match_threshold: o.rerankMatchThreshold,
      }),
      cache: defined({ enabled: o.cache, cache_threshold: o.cacheThreshold }),
    };
    return {
      query,
      ai_search_options: merge(
        Object.fromEntries(
          Object.entries(sections).filter(
            ([, value]) => Object.keys(value).length,
          ),
        ),
        o.aiSearchOptions ?? {},
      ),
    };
  }
  async _getRelevantDocuments(query: string): Promise<Document[]> {
    return this.search(query);
  }
  async search(
    query: string,
    options: { k?: number; signal?: AbortSignal } = {},
  ): Promise<Document[]> {
    const o = this.options;
    const prefix =
      o.namespace && o.namespace !== "default"
        ? `ai-search/namespaces/${encodeURIComponent(o.namespace)}/instances`
        : "ai-search/instances";
    const response: any = o.binding
      ? await withAbort(
          o.binding.search(this.body(query, options.k)),
          options.signal,
        )
      : await this.rest!.request(
          `${prefix}/${encodeURIComponent(o.instanceName!)}/search`,
          { method: "POST", body: JSON.stringify(this.body(query)) },
        );
    const chunks = response?.result?.chunks ?? response?.chunks ?? [];
    if (!Array.isArray(chunks)) throw new Error("Invalid AI Search chunks");
    return chunks.map(
      (chunk) =>
        new Document({
          pageContent: chunk.text ?? "",
          metadata: {
            ...chunk.item?.metadata,
            id: chunk.id,
            score: chunk.score,
            type: chunk.type,
            filename: chunk.item?.key,
            timestamp: chunk.item?.timestamp,
            scoring_details: chunk.scoring_details,
            instance_id: o.instanceName ?? null,
          },
        }),
    );
  }
}
