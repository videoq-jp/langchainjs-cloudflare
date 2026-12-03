import { CloudflareAPIError } from "./transport.js";
export interface CloudflareRESTOptions {
  accountId: string;
  apiToken: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}
/** Shared REST envelope handling for D1, Vectorize, AI Search and Browser Run. */
export class CloudflareRESTClient {
  constructor(readonly options: CloudflareRESTOptions) {
    if (!options.accountId || !options.apiToken)
      throw new Error(
        "accountId and apiToken are required for REST operations",
      );
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const c = this.options;
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${c.apiToken}`);
    if (init.body && !headers.has("content-type"))
      headers.set("content-type", "application/json");
    const response = await (c.fetch ?? fetch)(
      `${(c.baseUrl ?? "https://api.cloudflare.com/client/v4").replace(/\/$/, "")}/accounts/${encodeURIComponent(c.accountId)}/${path}`,
      { ...init, headers },
    );
    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: T;
      errors?: unknown;
    } | null;
    if (!response.ok || payload?.success === false)
      throw new CloudflareAPIError(response.status, payload?.errors);
    if (!payload || !("result" in payload))
      throw new Error("Invalid Cloudflare API response");
    return payload.result as T;
  }
}
export function identifier(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value))
    throw new Error("Invalid SQL identifier");
  return `"${value}"`;
}
