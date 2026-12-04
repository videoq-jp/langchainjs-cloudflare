import {
  BaseStore,
  validateNamespace,
  getTextAtPath,
  type Item,
  type SearchItem,
  type Operation,
  type OperationResults,
  type PutOperation,
  type SearchOperation,
} from "@langchain/langgraph-checkpoint";
import { Document } from "@langchain/core/documents";
import { CloudflareWorkersAIEmbeddings } from "./embeddings.js";
import type { CloudflareConnection } from "./transport.js";
import type { CloudflareVectorizeOptions } from "./vectorstores.js";
import { CloudflareVectorize } from "./vectorstores.js";
/** Vectorize-backed LangGraph memory, following upstream langmem_vectorize_basestore.py. */
export class CloudflareVectorizeBaseStore extends BaseStore {
  constructor(readonly vectorstore: CloudflareVectorize) {
    super();
  }
  static checkIndexExists(
    indexes: Record<string, any>[],
    name: string,
  ): [boolean, Record<string, any> | undefined] {
    const found = indexes.find((index) => index.name === name);
    return [found !== undefined, found];
  }
  static async withCloudflareEmbeddings(options: {
    ai: CloudflareConnection;
    vectorize: CloudflareVectorizeOptions;
    embeddingModel?: string;
    dimensions?: number;
    description?: string;
  }): Promise<CloudflareVectorizeBaseStore> {
    const model = options.embeddingModel ?? "@cf/baai/bge-base-en-v1.5";
    const embedder = new CloudflareWorkersAIEmbeddings({
      ...options.ai,
      model,
      ...(model === "@cf/google/embeddinggemma-2" && options.dimensions
        ? { dimensions: options.dimensions }
        : {}),
    });
    const vectorstore = new CloudflareVectorize(embedder, options.vectorize);
    const name = options.vectorize.indexName;
    if (!name)
      throw new Error(
        "withCloudflareEmbeddings requires indexName and REST management credentials",
      );
    const [exists] = this.checkIndexExists(
      await vectorstore.listIndexes(),
      name,
    );
    if (!exists) {
      const dimensions =
        options.dimensions ??
        (
          {
            "@cf/baai/bge-small-en-v1.5": 384,
            "@cf/baai/bge-base-en-v1.5": 768,
            "@cf/baai/bge-large-en-v1.5": 1024,
            "@cf/baai/bge-m3": 1024,
          } as Record<string, number>
        )[model] ??
        768;
      await vectorstore.createIndex({
        dimensions,
        description: options.description,
      });
    }
    return new CloudflareVectorizeBaseStore(vectorstore);
  }
  async generateVectorId(namespace: string[], key: string): Promise<string> {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify([namespace, key])),
    );
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  }
  private fromDocument(document: Document): Item {
    const metadata = document.metadata;
    const value = JSON.parse(metadata.data ?? "{}");
    return {
      namespace: metadata.namespace_parts
        ? JSON.parse(metadata.namespace_parts)
        : metadata.namespace
          ? String(metadata.namespace).split("/")
          : [],
      key: String(metadata.key ?? ""),
      value,
      createdAt: new Date(metadata.created_at),
      updatedAt: new Date(metadata.updated_at),
    };
  }
  private async write(operation: PutOperation): Promise<void> {
    validateNamespace(operation.namespace);
    const id = await this.generateVectorId(operation.namespace, operation.key);
    if (operation.value === null) {
      await this.vectorstore.delete({ ids: [id] });
      return;
    }
    const previous = (await this.vectorstore.getByIds([id]))[0];
    const value = operation.value;
    let text: string;
    if (operation.index === false) text = `Item: ${operation.key}`;
    else if (operation.index)
      text =
        operation.index
          .flatMap((path) => getTextAtPath(value, path))
          .join(" ") || `Item: ${operation.key}`;
    else text = JSON.stringify(value);
    const now = new Date().toISOString();
    await this.vectorstore.addDocuments(
      [
        new Document({
          pageContent: text,
          metadata: {
            namespace: operation.namespace.join("/"),
            namespace_parts: JSON.stringify(operation.namespace),
            key: operation.key,
            data: JSON.stringify(value),
            created_at: previous?.metadata.created_at ?? now,
            updated_at: now,
            vector_id: id,
          },
        }),
      ],
      { ids: [id], upsert: true },
    );
  }
  private async read(namespace: string[], key: string): Promise<Item | null> {
    const document = (
      await this.vectorstore.getByIds([
        await this.generateVectorId(namespace, key),
      ])
    )[0];
    return document ? this.fromDocument(document) : null;
  }
  private async find(operation: SearchOperation): Promise<SearchItem[]> {
    validateNamespace(operation.namespacePrefix, {
      allowEmpty: true,
      allowReservedRoot: true,
    });
    const limit = operation.limit ?? 10,
      offset = operation.offset ?? 0;
    if (
      !Number.isSafeInteger(limit) ||
      !Number.isSafeInteger(offset) ||
      limit < 0 ||
      offset < 0
    )
      throw new Error("Invalid memory search pagination");
    if (limit === 0) return [];
    // Retain the memory store's bounded 20-candidate search contract. Do not claim a full scan.
    if (limit + offset > 20)
      throw new Error(
        "Vectorize memory search supports at most 20 candidates including offset",
      );
    const matches = await this.vectorstore.similaritySearchWithScore(
      operation.query ?? " ",
      limit + offset,
      { returnMetadata: "all" },
    );
    return matches
      .map(([document, score]) => ({ ...this.fromDocument(document), score }))
      .filter(
        (item) =>
          operation.namespacePrefix.every(
            (label, index) => item.namespace[index] === label,
          ) && matchesFilter(item.value, operation.filter),
      )
      .slice(offset, offset + limit);
  }
  async batch<Op extends Operation[]>(
    operations: Op,
  ): Promise<OperationResults<Op>> {
    const results: unknown[] = [];
    for (const operation of operations) {
      if ("value" in operation) {
        await this.write(operation);
        results.push(undefined);
      } else if ("key" in operation)
        results.push(await this.read(operation.namespace, operation.key));
      else if ("namespacePrefix" in operation)
        results.push(await this.find(operation));
      else results.push([]); // Upstream likewise has no Vectorize namespace enumeration API.
    }
    return results as OperationResults<Op>;
  }
}

function matchesFilter(
  value: Record<string, any>,
  filter?: Record<string, any>,
): boolean {
  return Object.entries(filter ?? {}).every(([key, expected]) => {
    const actual = value[key];
    if (!expected || typeof expected !== "object" || Array.isArray(expected))
      return JSON.stringify(actual) === JSON.stringify(expected);
    return Object.entries(expected).every(([operator, operand]) => {
      switch (operator) {
        case "$eq":
          return JSON.stringify(actual) === JSON.stringify(operand);
        case "$ne":
          return JSON.stringify(actual) !== JSON.stringify(operand);
        case "$gt":
          return actual > (operand as any);
        case "$gte":
          return actual >= (operand as any);
        case "$lt":
          return actual < (operand as any);
        case "$lte":
          return actual <= (operand as any);
        default:
          throw new Error("Unsupported memory filter operator " + operator);
      }
    });
  });
}
