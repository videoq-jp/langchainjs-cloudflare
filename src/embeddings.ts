import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings";
import { WorkersAITransport, type CloudflareConnection } from "./transport.js";

export interface CloudflareWorkersAIEmbeddingsParams
  extends EmbeddingsParams, CloudflareConnection {
  model?: string;
  dimensions?: number;
  batchSize?: number;
  stripNewLines?: boolean;
}
/** Port of upstream embeddings.py; query task prefixes remain the caller's choice. */
export class CloudflareWorkersAIEmbeddings extends Embeddings {
  readonly model: string;
  readonly dimensions?: number;
  readonly batchSize: number;
  readonly stripNewLines: boolean;
  private readonly transport: WorkersAITransport;
  constructor(params: CloudflareWorkersAIEmbeddingsParams) {
    super(params);
    this.model = params.model ?? "@cf/baai/bge-base-en-v1.5";
    this.dimensions = params.dimensions;
    this.batchSize = params.batchSize ?? 50;
    this.stripNewLines = params.stripNewLines ?? true;
    if (!Number.isSafeInteger(this.batchSize) || this.batchSize < 1)
      throw new Error("batchSize must be a positive integer");
    if (
      this.dimensions !== undefined &&
      (!Number.isSafeInteger(this.dimensions) || this.dimensions < 1)
    )
      throw new Error("dimensions must be a positive integer");
    this.transport = new WorkersAITransport(params);
  }
  async embedDocuments(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += this.batchSize) {
      const batch = texts
        .slice(offset, offset + this.batchSize)
        .map((text) =>
          this.stripNewLines ? text.replaceAll("\n", " ") : text,
        );
      const gemma = this.model === "@cf/google/embeddinggemma-2";
      const input = gemma
        ? {
            input: batch,
            encoding_format: "float",
            ...(this.dimensions ? { dimensions: this.dimensions } : {}),
          }
        : { text: batch };
      const result = await this.caller.call(() =>
        this.transport.run(this.model, input),
      );
      const data: unknown =
        result && typeof result === "object" && "data" in result
          ? result.data
          : result;
      if (!Array.isArray(data) || data.length !== batch.length)
        throw new Error("Invalid embedding response count");
      for (const [index, row] of data.entries()) {
        if (
          gemma &&
          (typeof row !== "object" ||
            row === null ||
            ("index" in row && row.index !== index))
        )
          throw new Error("Invalid embedding response order");
        const vector: unknown = gemma ? row.embedding : row;
        if (
          !Array.isArray(vector) ||
          vector.length === 0 ||
          !vector.every(
            (value) => typeof value === "number" && Number.isFinite(value),
          ) ||
          (this.dimensions !== undefined && vector.length !== this.dimensions)
        )
          throw new Error("Invalid embedding vector");
        vectors.push(vector);
      }
    }
    return vectors;
  }
  async embedQuery(text: string): Promise<number[]> {
    return (await this.embedDocuments([text]))[0];
  }
}
