import { withAbort } from "./async.js";
import { VectorStore } from "@langchain/core/vectorstores";
import { Document, type DocumentInterface } from "@langchain/core/documents";
import type { EmbeddingsInterface } from "@langchain/core/embeddings";
import {
  CloudflareRESTClient,
  identifier,
  type CloudflareRESTOptions,
} from "./api.js";
import { CloudflareD1Client, type D1Options } from "./d1.js";
export interface VectorizeVector {
  id: string;
  values?: number[] | Float32Array | Float64Array;
  metadata?: Record<string, any>;
  namespace?: string;
}
export type VectorizeInputVector = VectorizeVector & {
  values: number[] | Float32Array | Float64Array;
};
export interface VectorizeMatch extends VectorizeVector {
  score: number;
}
export interface VectorizeMutation {
  mutationId?: string;
  count?: number;
}
export interface VectorizeBinding {
  insert(vectors: VectorizeInputVector[]): Promise<VectorizeMutation>;
  upsert(vectors: VectorizeInputVector[]): Promise<VectorizeMutation>;
  query(
    vector: number[],
    options: Record<string, any>,
  ): Promise<{ matches: VectorizeMatch[] }>;
  getByIds(ids: string[]): Promise<VectorizeVector[]>;
  deleteByIds(ids: string[]): Promise<VectorizeMutation>;
  describe(): Promise<Record<string, any>>;
}
export interface CloudflareVectorizeOptions extends Partial<CloudflareRESTOptions> {
  binding?: VectorizeBinding;
  indexName?: string;
  d1?: D1Options;
  tableName?: string;
  pollIntervalMs?: number;
  maxWaitMs?: number;
}
export interface VectorizeSearchOptions {
  filter?: Record<string, any>;
  namespace?: string;
  returnMetadata?: "none" | "indexed" | "all";
  returnValues?: boolean;
}
export interface VectorizeAddOptions {
  ids?: string[];
  namespaces?: string[];
  upsert?: boolean;
  includeD1?: boolean;
  wait?: boolean;
}
/** Vectorize V2 plus optional D1 text storage, following upstream vectorstores.py. */
export class CloudflareVectorize extends VectorStore {
  declare FilterType: VectorizeSearchOptions;
  private readonly rest?: CloudflareRESTClient;
  readonly d1?: CloudflareD1Client;
  readonly tableName: string;
  constructor(
    embeddings: EmbeddingsInterface,
    readonly options: CloudflareVectorizeOptions,
  ) {
    super(embeddings, options);
    if (!options.binding) {
      if (!options.indexName || !options.accountId || !options.apiToken)
        throw new Error(
          "Provide Vectorize binding or REST credentials and indexName",
        );
      this.rest = new CloudflareRESTClient(options as CloudflareRESTOptions);
    }
    if (options.d1) this.d1 = new CloudflareD1Client(options.d1);
    this.tableName =
      options.tableName ?? options.indexName ?? "langchain_vectors";
    identifier(this.tableName);
    if (
      (options.pollIntervalMs ?? 5000) < 1 ||
      (options.maxWaitMs ?? 300000) < 1
    )
      throw new Error("Polling durations must be positive");
  }
  _vectorstoreType(): string {
    return "cloudflare_vectorize";
  }
  private path(suffix = "") {
    if (!this.options.indexName)
      throw new Error("indexName is required for REST index operations");
    return `vectorize/v2/indexes/${encodeURIComponent(this.options.indexName!)}${suffix ? "/" + suffix : ""}`;
  }
  async d1CreateTable(): Promise<void> {
    await this.requireD1().query(
      `CREATE TABLE IF NOT EXISTS ${identifier(this.tableName)} (id TEXT PRIMARY KEY, text TEXT NOT NULL, namespace TEXT, metadata TEXT)`,
    );
  }
  async d1DropTable(): Promise<void> {
    await this.requireD1().query(
      `DROP TABLE IF EXISTS ${identifier(this.tableName)}`,
    );
  }
  private requireD1(): CloudflareD1Client {
    if (!this.d1) throw new Error("D1 text storage is not configured");
    return this.d1;
  }
  async d1GetByIds(ids: string[]): Promise<Record<string, any>[]> {
    const rows: Record<string, any>[] = [];
    for (let offset = 0; offset < ids.length; offset += 90) {
      const batch = ids.slice(offset, offset + 90);
      rows.push(
        ...(await this.requireD1().query(
          `SELECT * FROM ${identifier(this.tableName)} WHERE id IN (${batch.map(() => "?").join(",")})`,
          batch,
        )),
      );
    }
    return rows;
  }
  async d1UpsertTexts(
    records: {
      id: string;
      text: string;
      namespace?: string;
      metadata?: Record<string, any>;
    }[],
    upsert = false,
  ): Promise<void> {
    const sql = `INSERT INTO ${identifier(this.tableName)} (id,text,namespace,metadata) VALUES (?,?,?,?)${upsert ? " ON CONFLICT(id) DO UPDATE SET text=excluded.text,namespace=excluded.namespace,metadata=excluded.metadata" : ""}`;
    for (let offset = 0; offset < records.length; offset += 50)
      await this.requireD1().batch(
        records.slice(offset, offset + 50).map((row) => ({
          sql,
          params: [
            row.id,
            row.text,
            row.namespace ?? null,
            JSON.stringify(row.metadata ?? {}),
          ],
        })),
      );
  }
  async d1Delete(ids: string[]): Promise<void> {
    for (let offset = 0; offset < ids.length; offset += 90) {
      const batch = ids.slice(offset, offset + 90);
      await this.requireD1().query(
        `DELETE FROM ${identifier(this.tableName)} WHERE id IN (${batch.map(() => "?").join(",")})`,
        batch,
      );
    }
  }
  async d1MetadataQuery(
    filters: Record<string, string[]>,
    operation: "AND" | "OR" = "AND",
  ): Promise<Record<string, any>[]> {
    if (!["AND", "OR"].includes(operation))
      throw new Error("Invalid metadata filter operation");
    const entries = Object.entries(filters);
    if (!entries.length) return [];
    const params: string[] = [];
    const clauses = entries.map(([key, values]) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || !Array.isArray(values))
        throw new Error("Invalid metadata filter");
      if (!values.length) return "0";
      params.push(`$.${key}`, ...values);
      return `EXISTS (SELECT 1 FROM json_each(metadata, ?) WHERE json_each.value IN (${values.map(() => "?").join(",")}))`;
    });
    return this.requireD1().query(
      `SELECT * FROM ${identifier(this.tableName)} WHERE ${clauses.map((clause) => "(" + clause + ")").join(` ${operation} `)}`,
      params,
    );
  }
  async addDocuments(
    documents: DocumentInterface[],
    options: VectorizeAddOptions = {},
  ): Promise<string[]> {
    return this.addVectors(
      await this.embeddings.embedDocuments(
        documents.map((document) => document.pageContent),
      ),
      documents,
      options,
    );
  }
  async addTexts(
    texts: string[],
    metadatas?: Record<string, any>[],
    options: VectorizeAddOptions = {},
  ): Promise<string[]> {
    return this.addDocuments(
      texts.map(
        (text, i) =>
          new Document({ pageContent: text, metadata: metadatas?.[i] ?? {} }),
      ),
      options,
    );
  }
  async addVectors(
    vectors: number[][],
    documents: DocumentInterface[],
    options: VectorizeAddOptions = {},
  ): Promise<string[]> {
    if (vectors.length !== documents.length || documents.length > 5000)
      throw new Error(
        "Vector/document count mismatch or more than 5000 vectors",
      );
    if (!documents.length) return [];
    if (options.ids && options.ids.length !== documents.length)
      throw new Error("ID/document count mismatch");
    if (options.namespaces && options.namespaces.length !== documents.length)
      throw new Error("Namespace/document count mismatch");
    const ids =
      options.ids ??
      documents.map((document) => document.id ?? crypto.randomUUID());
    if (new Set(ids).size !== ids.length || ids.some((id) => !id))
      throw new Error("Vector IDs must be nonempty and unique");
    const records = vectors.map((values, i) => ({
      id: ids[i],
      values,
      metadata: documents[i].metadata,
      ...(options.namespaces?.[i] ? { namespace: options.namespaces[i] } : {}),
    }));
    const mutation = this.options.binding
      ? await this.options.binding[options.upsert ? "upsert" : "insert"](
          records,
        )
      : await this.rest!.request<VectorizeMutation>(
          this.path(options.upsert ? "upsert" : "insert"),
          {
            method: "POST",
            headers: { "content-type": "application/x-ndjson" },
            body: records.map((record) => JSON.stringify(record)).join("\n"),
          },
        );
    if (this.d1 && options.includeD1 !== false) {
      await this.d1CreateTable();
      await this.d1UpsertTexts(
        records.map((record, i) => ({
          ...record,
          text: documents[i].pageContent,
        })),
        options.upsert,
      );
    }
    if (options.wait && mutation.mutationId)
      await this.waitForMutation(mutation.mutationId);
    return ids;
  }
  private async toDocuments(vectors: VectorizeVector[]): Promise<Document[]> {
    const texts = this.d1
      ? new Map(
          (await this.d1GetByIds(vectors.map((vector) => vector.id))).map(
            (row) => [row.id, row.text],
          ),
        )
      : new Map<string, string>();
    return vectors.map(
      (vector) =>
        new Document({
          id: vector.id,
          pageContent: texts.get(vector.id) ?? "",
          metadata: {
            ...vector.metadata,
            ...(vector.namespace ? { _namespace: vector.namespace } : {}),
            ...(vector.values ? { _values: Array.from(vector.values) } : {}),
          },
        }),
    );
  }
  async similaritySearchVectorWithScore(
    vector: number[],
    k: number,
    options: VectorizeSearchOptions = {},
  ): Promise<[Document, number][]> {
    if (!Number.isSafeInteger(k) || k < 1 || k > 100)
      throw new Error("k must be an integer between 1 and 100");
    const query = {
      topK: Math.min(
        k,
        (options.returnMetadata !== undefined &&
          options.returnMetadata !== "none") ||
          options.returnValues
          ? 50
          : 100,
      ),
      returnMetadata: options.returnMetadata ?? "none",
      returnValues: options.returnValues ?? false,
      ...(options.filter ? { filter: options.filter } : {}),
      ...(options.namespace ? { namespace: options.namespace } : {}),
    };
    const result = this.options.binding
      ? await this.options.binding.query(vector, query)
      : await this.rest!.request<{ matches: VectorizeMatch[] }>(
          this.path("query"),
          { method: "POST", body: JSON.stringify({ vector, ...query }) },
        );
    const documents = await this.toDocuments(result.matches);
    return documents.map((document, i) => [document, result.matches[i].score]);
  }
  async getByIds(ids: string[]): Promise<Document[]> {
    if (!ids.length) return [];
    const vectors = this.options.binding
      ? await this.options.binding.getByIds(ids)
      : await this.rest!.request<VectorizeVector[]>(this.path("get_by_ids"), {
          method: "POST",
          body: JSON.stringify({ ids }),
        });
    return this.toDocuments(vectors);
  }
  async delete(options: {
    ids: string[];
    includeD1?: boolean;
    wait?: boolean;
  }): Promise<void> {
    if (!options.ids.length) return;
    const mutation = this.options.binding
      ? await this.options.binding.deleteByIds(options.ids)
      : await this.rest!.request<VectorizeMutation>(
          this.path("delete_by_ids"),
          { method: "POST", body: JSON.stringify({ ids: options.ids }) },
        );
    if (this.d1 && options.includeD1 !== false)
      await this.d1Delete(options.ids);
    if (options.wait && mutation.mutationId)
      await this.waitForMutation(mutation.mutationId);
  }
  async getIndexInfo(): Promise<Record<string, any>> {
    return this.options.binding
      ? this.options.binding.describe()
      : this.rest!.request(this.path("info"));
  }
  async waitForMutation(mutationId?: string): Promise<void> {
    const deadline = Date.now() + (this.options.maxWaitMs ?? 300000);
    while (Date.now() < deadline) {
      const info = await withAbort(
        this.getIndexInfo(),
        AbortSignal.timeout(
          Math.max(1, Math.min(30000, deadline - Date.now())),
        ),
      );
      if (
        mutationId
          ? info.processedUpToMutation === mutationId
          : info.dimensions !== undefined
      )
        return;
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.min(
            this.options.pollIntervalMs ?? 5000,
            Math.max(0, deadline - Date.now()),
          ),
        ),
      );
    }
    throw new Error("Timed out waiting for Vectorize mutation");
  }
  private admin(): CloudflareRESTClient {
    if (this.rest) return this.rest;
    if (!this.options.accountId || !this.options.apiToken)
      throw new Error("Vectorize administration requires REST credentials");
    return new CloudflareRESTClient(this.options as CloudflareRESTOptions);
  }
  async getIndex(): Promise<Record<string, any>> {
    return this.admin().request(this.path());
  }
  async createIndex(config: {
    dimensions: number;
    metric?: "cosine" | "euclidean" | "dot-product";
    description?: string;
    includeD1?: boolean;
    wait?: boolean;
  }): Promise<Record<string, any>> {
    if (!this.options.indexName)
      throw new Error("indexName is required to create an index");
    if (!Number.isSafeInteger(config.dimensions) || config.dimensions < 1)
      throw new Error("dimensions must be positive");
    const result = await this.admin().request<Record<string, any>>(
      "vectorize/v2/indexes",
      {
        method: "POST",
        body: JSON.stringify({
          name: this.options.indexName,
          config: {
            dimensions: config.dimensions,
            metric: config.metric ?? "cosine",
          },
          description: config.description,
        }),
      },
    );
    if (this.d1 && config.includeD1 !== false) await this.d1CreateTable();
    if (config.wait) await this.waitForMutation();
    return result;
  }
  async listIndexes(): Promise<Record<string, any>[]> {
    return this.admin().request("vectorize/v2/indexes");
  }
  async deleteIndex(options: { includeD1?: boolean } = {}): Promise<void> {
    await this.admin().request(this.path(), { method: "DELETE" });
    if (this.d1 && options.includeD1 !== false) await this.d1DropTable();
  }
  async createMetadataIndex(
    propertyName: string,
    indexType: "string" | "number" | "boolean" = "string",
    options: { wait?: boolean } = {},
  ): Promise<VectorizeMutation> {
    const result = await this.admin().request<VectorizeMutation>(
      this.path("metadata_index/create"),
      {
        method: "POST",
        body: JSON.stringify({ propertyName, indexType }),
      },
    );
    if (options.wait && result.mutationId)
      await this.waitForMutation(result.mutationId);
    return result;
  }
  async listMetadataIndexes(): Promise<Record<string, any>[]> {
    const result = await this.admin().request<{
      metadataIndexes?: Record<string, any>[];
    }>(this.path("metadata_index/list"));
    return result.metadataIndexes ?? [];
  }
  async deleteMetadataIndex(
    propertyName: string,
    options: { wait?: boolean } = {},
  ): Promise<VectorizeMutation> {
    const result = await this.admin().request<VectorizeMutation>(
      this.path("metadata_index/delete"),
      {
        method: "POST",
        body: JSON.stringify({ propertyName }),
      },
    );
    if (options.wait && result.mutationId)
      await this.waitForMutation(result.mutationId);
    return result;
  }
  static async fromDocuments(
    documents: DocumentInterface[],
    embeddings: EmbeddingsInterface,
    config: CloudflareVectorizeOptions,
  ): Promise<CloudflareVectorize> {
    const store = new CloudflareVectorize(embeddings, config);
    await store.addDocuments(documents);
    return store;
  }
  static async fromTexts(
    texts: string[],
    metadatas: Record<string, any>[],
    embeddings: EmbeddingsInterface,
    config: CloudflareVectorizeOptions,
  ): Promise<CloudflareVectorize> {
    return this.fromDocuments(
      texts.map(
        (text, i) =>
          new Document({ pageContent: text, metadata: metadatas[i] ?? {} }),
      ),
      embeddings,
      config,
    );
  }
}
