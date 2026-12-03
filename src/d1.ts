import { CloudflareRESTClient, type CloudflareRESTOptions } from "./api.js";
export type D1Value =
  string | number | null | ArrayBuffer | Uint8Array | number[];
export interface D1Result<T = Record<string, unknown>> {
  success: boolean;
  results?: T[];
  error?: string;
  meta?: Record<string, unknown>;
}
export interface D1Statement {
  bind(...values: D1Value[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}
export interface D1Binding {
  prepare(sql: string): D1Statement;
  batch<T = Record<string, unknown>>(
    statements: D1Statement[],
  ): Promise<D1Result<T>[]>;
}
export interface D1Options extends Partial<CloudflareRESTOptions> {
  binding?: D1Binding;
  databaseId?: string;
}
export interface D1Query {
  sql: string;
  params?: D1Value[];
}
/** D1 batch is transactional. Each query's result is checked on both transports. */
export class CloudflareD1Client {
  private readonly rest?: CloudflareRESTClient;
  constructor(readonly options: D1Options) {
    if (!options.binding) {
      if (!options.databaseId || !options.accountId || !options.apiToken)
        throw new Error(
          "Provide D1 binding or REST credentials and databaseId",
        );
      this.rest = new CloudflareRESTClient(options as CloudflareRESTOptions);
    }
  }
  async batch<T = Record<string, unknown>>(queries: D1Query[]): Promise<T[][]> {
    if (!queries.length) return [];
    let results: D1Result<T>[];
    if (this.options.binding)
      results = await this.options.binding.batch<T>(
        queries.map((query) =>
          this.options
            .binding!.prepare(query.sql)
            .bind(...(query.params ?? [])),
        ),
      );
    else
      results = await this.rest!.request<D1Result<T>[]>(
        `d1/database/${encodeURIComponent(this.options.databaseId!)}/query`,
        {
          method: "POST",
          body: JSON.stringify({
            batch: queries.map((query) => ({
              sql: query.sql,
              params: query.params?.map((value) =>
                value instanceof ArrayBuffer
                  ? Array.from(new Uint8Array(value))
                  : value instanceof Uint8Array
                    ? Array.from(value)
                    : value,
              ),
            })),
          }),
        },
      );
    if (
      results.length !== queries.length ||
      results.some((result) => !result.success)
    )
      throw new Error("D1 query failed");
    return results.map((result) => result.results ?? []);
  }
  async query<T = Record<string, unknown>>(
    sql: string,
    params: D1Value[] = [],
  ): Promise<T[]> {
    return (await this.batch<T>([{ sql, params }]))[0];
  }
}
