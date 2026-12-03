import { BaseDocumentLoader } from "@langchain/core/document_loaders/base";
import { Document } from "@langchain/core/documents";
import { Tool } from "@langchain/core/tools";
import type { CallbackManagerForToolRun } from "@langchain/core/callbacks/manager";
import type { ToolRunnableConfig } from "@langchain/core/tools";
import type { CloudflareRESTOptions } from "./api.js";
import { CloudflareAPIError } from "./transport.js";
import { withAbort } from "./async.js";
type Json = Record<string, any>;
export type BrowserRunMode =
  | "markdown"
  | "content"
  | "scrape"
  | "crawl"
  | "json"
  | "links"
  | "screenshot"
  | "pdf"
  | "snapshot"
  | "accessibilityTree";
export interface BrowserRunResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: { cancel(reason?: unknown): Promise<void> } | null;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface BrowserRunBinding {
  quickAction(action: string, params: Json): Promise<BrowserRunResponse>;
}
export interface BrowserRunOptions extends Partial<CloudflareRESTOptions> {
  binding?: BrowserRunBinding;
  browser?: string;
  requestTimeoutMs?: number;
  gotoOptions?: Json;
  viewport?: Json;
  waitForSelector?: Json;
  cookies?: Json[];
  extraHeaders?: Record<string, string>;
  rejectResourceTypes?: string[];
}
function shared(o: BrowserRunOptions): Json {
  return Object.fromEntries(
    Object.entries({
      gotoOptions: o.gotoOptions,
      viewport: o.viewport,
      waitForSelector: o.waitForSelector,
      cookies: o.cookies,
      setExtraHTTPHeaders: o.extraHeaders,
      rejectResourceTypes: o.rejectResourceTypes,
    }).filter(([, value]) => value !== undefined),
  );
}
class BrowserRunClient {
  constructor(readonly options: BrowserRunOptions) {
    if (options.binding && options.browser)
      throw new Error("Alternate browser runtimes require REST");
    if (!options.binding && (!options.accountId || !options.apiToken))
      throw new Error("Browser Run requires binding or accountId and apiToken");
    if (
      !Number.isFinite(options.requestTimeoutMs ?? 60000) ||
      (options.requestTimeoutMs ?? 60000) <= 0
    )
      throw new Error("requestTimeoutMs must be positive");
  }
  async request(
    action: string,
    body?: Json,
    options: {
      method?: string;
      signal?: AbortSignal;
      query?: Record<string, string>;
    } = {},
  ): Promise<BrowserRunResponse> {
    const c = this.options;
    const timeout = AbortSignal.timeout(c.requestTimeoutMs ?? 60000);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
    signal.throwIfAborted();
    let response: BrowserRunResponse;
    if (c.binding)
      response = await withAbort(
        c.binding.quickAction(action, body ?? {}),
        signal,
      );
    else {
      const query = new URLSearchParams(options.query);
      if (c.browser && action === "crawl") query.set("browser", c.browser);
      else if (c.browser && !action.startsWith("crawl/"))
        query.set("browser", c.browser);
      const url = `${(c.baseUrl ?? "https://api.cloudflare.com/client/v4").replace(/\/$/, "")}/accounts/${encodeURIComponent(c.accountId!)}/browser-rendering/${action}${query.size ? "?" + query : ""}`;
      response = await withAbort(
        (c.fetch ?? fetch)(url, {
          method: options.method ?? "POST",
          headers: {
            authorization: `Bearer ${c.apiToken}`,
            "content-type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
        }),
        signal,
      );
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new CloudflareAPIError(response.status, undefined);
    }
    return response;
  }
  async json(
    action: string,
    body?: Json,
    options?: {
      method?: string;
      signal?: AbortSignal;
      query?: Record<string, string>;
    },
  ): Promise<any> {
    const timeout = AbortSignal.timeout(this.options.requestTimeoutMs ?? 60000);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
    const response = await this.request(action, body, { ...options, signal });
    const data = (await withAbort(response.json(), signal)) as Json;
    if (!data || typeof data !== "object")
      throw new Error("Invalid Browser Run response");
    if (data.success === false)
      throw new CloudflareAPIError(response.status, data.errors);
    if (!("result" in data)) throw new Error("Invalid Browser Run response");
    return data.result;
  }
}
export interface CloudflareBrowserRunLoaderOptions extends BrowserRunOptions {
  urls: string[];
  mode?: "markdown" | "content" | "scrape" | "crawl";
  elements?: { selector: string }[];
  crawlLimit?: number;
  crawlDepth?: number;
  crawlFormats?: string[];
  crawlOptions?: Json;
  crawlPollIntervalMs?: number;
  crawlTimeoutMs?: number;
}
/** Browser Run ingestion; crawling is REST-only, as in upstream loaders.py. */
export class CloudflareBrowserRunLoader extends BaseDocumentLoader {
  private readonly client: BrowserRunClient;
  readonly mode: "markdown" | "content" | "scrape" | "crawl";
  constructor(readonly options: CloudflareBrowserRunLoaderOptions) {
    super();
    this.mode = options.mode ?? "markdown";
    this.client = new BrowserRunClient(options);
    if (!["markdown", "content", "scrape", "crawl"].includes(this.mode))
      throw new Error("Invalid loader mode");
    if (this.mode === "crawl" && options.binding)
      throw new Error("Browser Run crawling requires REST");
    if (
      (options.crawlPollIntervalMs ?? 2000) <= 0 ||
      (options.crawlTimeoutMs ?? 300000) <= 0
    )
      throw new Error("Crawl polling durations must be positive");
  }
  async *lazyLoad(signal?: AbortSignal): AsyncGenerator<Document> {
    for (const url of this.options.urls) {
      signal?.throwIfAborted();
      if (this.mode === "crawl") {
        yield* await this.crawl(url, signal);
        continue;
      }
      const result = await this.client.json(
        this.mode,
        {
          url,
          ...shared(this.options),
          ...(this.mode === "scrape"
            ? { elements: this.options.elements ?? [{ selector: "body" }] }
            : {}),
        },
        { signal },
      );
      if (this.mode === "scrape") {
        if (!Array.isArray(result))
          throw new Error("Invalid Browser Run scrape result");
        for (const group of result) {
          const text = (group.results ?? [])
            .map((item: Json) => item.text ?? "")
            .filter(Boolean)
            .join("\n");
          if (text)
            yield new Document({
              pageContent: text,
              metadata: {
                source: url,
                mode: this.mode,
                selector: group.selector ?? "",
              },
            });
        }
      } else
        yield new Document({
          pageContent: String(result ?? ""),
          metadata: { source: url, mode: this.mode },
        });
    }
  }
  async load(signal?: AbortSignal): Promise<Document[]> {
    const documents = [];
    for await (const document of this.lazyLoad(signal))
      documents.push(document);
    return documents;
  }
  private async crawl(url: string, signal?: AbortSignal): Promise<Document[]> {
    const o = this.options;
    const job = await this.client.json(
      "crawl",
      {
        url,
        limit: o.crawlLimit ?? 10,
        depth: o.crawlDepth ?? 2,
        formats: o.crawlFormats ?? ["markdown"],
        ...shared(o),
        ...o.crawlOptions,
      },
      { signal },
    );
    if (!job) return [];
    const action = `crawl/${encodeURIComponent(String(job))}`;
    const timeout = AbortSignal.timeout(o.crawlTimeoutMs ?? 300000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    // TS surfaces deadline failures rather than returning silently partial documents.
    for (;;) {
      const result = await withAbort(
        this.client.json(action, undefined, {
          method: "GET",
          signal: deadline,
        }),
        deadline,
      );
      if (
        [
          "completed",
          "errored",
          "cancelled_due_to_timeout",
          "cancelled_due_to_limits",
          "cancelled_by_user",
        ].includes(result.status)
      )
        break;
      await withAbort(
        new Promise((resolve) =>
          setTimeout(resolve, o.crawlPollIntervalMs ?? 2000),
        ),
        deadline,
      );
    }
    const documents: Document[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const result = await this.client.json(action, undefined, {
        method: "GET",
        signal: deadline,
        query: cursor === undefined ? {} : { cursor },
      });
      for (const record of result.records ?? []) {
        if (record.status !== "completed") continue;
        const content =
          record.markdown ||
          record.html ||
          (record.json === undefined ? "" : JSON.stringify(record.json));
        if (content)
          documents.push(
            new Document({
              pageContent: content,
              metadata: {
                source: record.url ?? url,
                mode: "crawl",
                title: record.metadata?.title ?? "",
                status_code: record.metadata?.status ?? 0,
              },
            }),
          );
      }
      if (result.cursor === undefined || result.cursor === null) break;
      const next = String(result.cursor);
      if (cursors.has(next))
        throw new Error("Browser Run returned a repeated crawl cursor");
      cursors.add(next);
      cursor = next;
    }
    return documents;
  }
}
export interface CloudflareBrowserRunToolOptions extends BrowserRunOptions {
  mode?: Exclude<BrowserRunMode, "crawl" | "scrape" | "content">;
  name?: string;
  description?: string;
  jsonPrompt?: string;
  jsonResponseFormat?: Json;
  snapshotFormats?: string[];
  accessibilityTreeRoot?: string;
  accessibilityTreeInterestingOnly?: boolean;
}
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
export class CloudflareBrowserRunTool extends Tool<string> {
  name: string;
  description: string;
  readonly mode: NonNullable<CloudflareBrowserRunToolOptions["mode"]>;
  private readonly client: BrowserRunClient;
  constructor(readonly options: CloudflareBrowserRunToolOptions) {
    super();
    this.mode = options.mode ?? "markdown";
    if (
      ![
        "markdown",
        "json",
        "links",
        "screenshot",
        "pdf",
        "snapshot",
        "accessibilityTree",
      ].includes(this.mode)
    )
      throw new Error("Invalid Browser Run tool mode");
    this.name = options.name ?? `cloudflare_browser_${this.mode}`;
    this.description =
      options.description ??
      `Read a URL using Cloudflare Browser Run (${this.mode}).`;
    this.client = new BrowserRunClient(options);
  }
  async _call(
    url: string,
    _manager?: CallbackManagerForToolRun,
    config?: ToolRunnableConfig,
  ): Promise<string> {
    const o = this.options;
    const body: Json = { url, ...shared(o) };
    if (this.mode === "json") {
      if (o.jsonPrompt) body.prompt = o.jsonPrompt;
      if (o.jsonResponseFormat) body.response_format = o.jsonResponseFormat;
    }
    if (this.mode === "snapshot")
      body.formats = o.snapshotFormats ?? ["markdown", "screenshot"];
    if (this.mode === "accessibilityTree") {
      if (o.accessibilityTreeRoot !== undefined)
        body.root = o.accessibilityTreeRoot;
      if (o.accessibilityTreeInterestingOnly !== undefined)
        body.interestingOnly = o.accessibilityTreeInterestingOnly;
    }
    if (this.mode === "screenshot" || this.mode === "pdf") {
      const timeout = AbortSignal.timeout(o.requestTimeoutMs ?? 60000);
      const signal = config?.signal
        ? AbortSignal.any([config.signal, timeout])
        : timeout;
      const response = await this.client.request(this.mode, body, { signal });
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("json") || type.includes("html")) {
        void response.body?.cancel().catch(() => {});
        throw new Error(
          "Browser Run returned an error document instead of binary",
        );
      }
      return base64(
        new Uint8Array(await withAbort(response.arrayBuffer(), signal)),
      );
    }
    const result = await this.client.json(this.mode, body, {
      signal: config?.signal,
    });
    if (this.mode === "links") return (result as string[]).join("\n");
    return typeof result === "string"
      ? result
      : JSON.stringify(result, null, 2);
  }
}
