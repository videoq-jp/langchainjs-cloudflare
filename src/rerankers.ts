import { Document, type DocumentInterface } from "@langchain/core/documents";
import { WorkersAITransport, type CloudflareConnection } from "./transport.js";
export interface RerankResult {
  index: number;
  score: number;
  text?: string;
  document?: DocumentInterface;
}
export class CloudflareWorkersAIReranker {
  private readonly transport: WorkersAITransport;
  readonly model: string;
  constructor(
    options: CloudflareConnection & { model?: string; timeoutMs?: number },
  ) {
    this.model = options.model ?? "@cf/baai/bge-reranker-base";
    this.transport = new WorkersAITransport(options);
    this.timeoutMs = options.timeoutMs ?? 60000;
  }
  readonly timeoutMs: number;
  async rerank(
    query: string,
    documents: (string | DocumentInterface)[],
    options: {
      topK?: number;
      returnDocuments?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<RerankResult[]> {
    if (!documents.length) return [];
    if (
      options.topK !== undefined &&
      (!Number.isSafeInteger(options.topK) || options.topK < 1)
    )
      throw new Error("topK must be a positive integer");
    const deadline = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([deadline, options.signal])
      : deadline;
    const result = (await this.transport.run(
      this.model,
      {
        query,
        contexts: documents.map((document) => ({
          text: typeof document === "string" ? document : document.pageContent,
        })),
        ...(options.topK !== undefined ? { top_k: options.topK } : {}),
      },
      signal,
    )) as
      | { response?: { id: number; score: number }[] }
      | { id: number; score: number }[];
    const rows = Array.isArray(result) ? result : result.response;
    if (!Array.isArray(rows)) throw new Error("Invalid reranking response");
    return rows
      .map((row) => {
        if (
          !Number.isInteger(row.id) ||
          row.id < 0 ||
          row.id >= documents.length ||
          !Number.isFinite(row.score)
        )
          throw new Error("Invalid reranking result");
        const original = documents[row.id];
        return {
          index: row.id,
          score: row.score,
          ...(options.returnDocuments !== false
            ? {
                text:
                  typeof original === "string"
                    ? original
                    : original.pageContent,
                ...(typeof original === "string" ? {} : { document: original }),
              }
            : {}),
        };
      })
      .sort((a, b) => b.score - a.score);
  }
  async compressDocuments(
    documents: DocumentInterface[],
    query: string,
    options: { topK?: number; signal?: AbortSignal } = {},
  ): Promise<Document[]> {
    return (await this.rerank(query, documents, options)).map((result) => {
      const document = documents[result.index];
      return new Document({
        ...document,
        metadata: { ...document.metadata, relevance_score: result.score },
      });
    });
  }
}
