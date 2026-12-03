/** Structural types keep the runtime independent of Node and workers-types. */
export interface AiBinding {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
}
export interface CloudflareConnection {
  binding?: AiBinding;
  accountId?: string;
  apiToken?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  aiGateway?: string;
  rejectIfBusy?: boolean;
}
export class CloudflareAPIError extends Error {
  constructor(
    public readonly status: number,
    public readonly errors: unknown,
  ) {
    super(`Cloudflare request failed (HTTP ${status})`);
    this.name = "CloudflareAPIError";
  }
}
export class WorkersAITransport {
  constructor(private readonly connection: CloudflareConnection) {
    if (
      !connection.binding &&
      (!connection.accountId || !connection.apiToken)
    ) {
      throw new Error("Provide a Workers AI binding or accountId and apiToken");
    }
  }
  async run(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    signal?.throwIfAborted();
    const c = this.connection;
    const options: Record<string, unknown> = {};
    if (c.rejectIfBusy !== undefined) options.rejectIfBusy = c.rejectIfBusy;
    if (c.aiGateway) options.gateway = { id: c.aiGateway };
    if (c.binding) {
      const result = await c.binding.run(model, input, {
        ...options,
        ...(signal ? { signal } : {}),
      });
      signal?.throwIfAborted();
      return result;
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${c.apiToken}`,
      "content-type": "application/json",
    };
    if (c.aiGateway) headers["cf-aig-gateway-id"] = c.aiGateway;
    const body = {
      ...input,
      ...(c.rejectIfBusy !== undefined
        ? {
            options: {
              ...(typeof input.options === "object" && input.options
                ? input.options
                : {}),
              rejectIfBusy: c.rejectIfBusy,
            },
          }
        : {}),
    };
    const response = await (c.fetch ?? fetch)(
      `${(c.baseUrl ?? "https://api.cloudflare.com/client/v4").replace(/\/$/, "")}/accounts/${encodeURIComponent(c.accountId!)}/ai/run/${model}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      },
    );
    if (!response.ok)
      throw new CloudflareAPIError(
        response.status,
        await response.json().catch(() => null),
      );
    if (input.stream) return response.body;
    const payload = (await response.json()) as {
      success?: boolean;
      errors?: unknown;
      result?: unknown;
    };
    if (payload.success === false)
      throw new CloudflareAPIError(response.status, payload.errors);
    if (!("result" in payload))
      throw new Error("Invalid Cloudflare response: missing result");
    return payload.result;
  }
}
