import { withAbort } from "./async.js";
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
  sessionId?: string;
  aigAllowedModels?: string[];
  aigSessionId?: string;
  aigTurnId?: string;
  aigNoSessionAffinity?: boolean;
  aigRequestTimeout?: number;
  aigMaxAttempts?: number;
  aigRetryDelay?: number;
  aigBackoff?: string;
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
export type EndpointFormat = "workers_ai" | "openai_compatible";
export interface AITransportResult {
  data: unknown;
  metadata: Record<string, unknown>;
}
export function createBindingRunOptions(
  c: CloudflareConnection,
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  if (c.rejectIfBusy !== undefined) options.rejectIfBusy = c.rejectIfBusy;
  if (c.aiGateway) options.gateway = { id: c.aiGateway };
  const headers: Record<string, string> = {};
  if (c.sessionId) headers["x-session-affinity"] = c.sessionId;
  if (c.aigAllowedModels)
    headers["cf-aig-allowed-models"] = c.aigAllowedModels.join(",");
  if (c.aigSessionId) headers["cf-aig-session-id"] = c.aigSessionId;
  if (c.aigTurnId) headers["cf-aig-turn-id"] = c.aigTurnId;
  if (c.aigNoSessionAffinity) headers["cf-aig-no-session-affinity"] = "true";
  if (Object.keys(headers).length) options.extraHeaders = headers;
  return options;
}
export function responseModelMetadata(
  model: string,
  data: unknown,
  headers?: Headers,
): Record<string, unknown> {
  const route =
    model.startsWith("dynamic/") || model.toLowerCase() === "cloudflare/auto";
  const reported =
    data && typeof data === "object" && "model" in data
      ? data.model
      : undefined;
  let resolved =
    typeof reported === "string" &&
    reported &&
    !reported.startsWith("dynamic/") &&
    reported.toLowerCase() !== "cloudflare/auto"
      ? reported
      : route
        ? null
        : model;
  const metadata: Record<string, unknown> = {
    model_name: resolved,
    model: resolved,
    ...(route ? { requested_model: model } : {}),
  };
  if (model.toLowerCase() === "cloudflare/auto") {
    const routed = headers?.get("cf-aig-routed-model");
    if (routed && routed !== model) {
      metadata.model_name = routed;
      metadata.model = routed;
    }
    const gateway: Record<string, string> = {};
    for (const [header, key] of [
      ["cf-aig-routing-reason", "routing_reason"],
      ["cf-aig-routing-decision-id", "routing_decision_id"],
      ["cf-aig-request-id", "request_id"],
    ]) {
      const value = headers?.get(header);
      if (value) gateway[key] = value;
    }
    if (Object.keys(gateway).length) metadata.ai_gateway = gateway;
  }
  return metadata;
}
export class WorkersAITransport {
  constructor(
    private readonly connection: CloudflareConnection,
    readonly endpointFormat: EndpointFormat = "workers_ai",
  ) {
    if (!connection.binding && (!connection.accountId || !connection.apiToken))
      throw new Error("Provide a Workers AI binding or accountId and apiToken");
    if (connection.binding && endpointFormat !== "workers_ai")
      throw new Error(
        "openai_compatible endpoint requires REST; bindings use AI.run",
      );
  }
  async run(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return (await this.runDetailed(model, input, signal)).data;
  }
  async runDetailed(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<AITransportResult> {
    signal?.throwIfAborted();
    const c = this.connection;
    let response: Response | undefined;
    if (c.binding) {
      const options = createBindingRunOptions(c);
      if (model.toLowerCase() === "cloudflare/auto")
        options.returnRawResponse = true;
      const result = await withAbort(
        c.binding.run(model, input, {
          ...options,
          ...(signal ? { signal } : {}),
        }),
        signal,
      );
      signal?.throwIfAborted();
      if (result instanceof Response) response = result;
      else {
        const data =
          result && typeof result === "object" && "result" in result
            ? result.result
            : result;
        return { data, metadata: responseModelMetadata(model, data) };
      }
    } else {
      const headers: Record<string, string> = {
        authorization: `Bearer ${c.apiToken}`,
        "content-type": "application/json",
      };
      if (c.sessionId) headers["x-session-affinity"] = c.sessionId;
      if (c.aiGateway) {
        headers["cf-aig-gateway-id"] = c.aiGateway;
        Object.assign(headers, createBindingRunOptions(c).extraHeaders);
        for (const [field, header] of [
          ["aigRequestTimeout", "cf-aig-request-timeout"],
          ["aigMaxAttempts", "cf-aig-max-attempts"],
          ["aigRetryDelay", "cf-aig-retry-delay"],
          ["aigBackoff", "cf-aig-backoff"],
        ] as const)
          if (c[field] !== undefined) headers[header] = String(c[field]);
      }
      const body = {
        ...input,
        ...(this.endpointFormat === "openai_compatible" ? { model } : {}),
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
      const path =
        this.endpointFormat === "openai_compatible"
          ? "ai/v1/chat/completions"
          : `ai/run/${model.split("/").map(encodeURIComponent).join("/")}`;
      response = await withAbort(
        (c.fetch ?? fetch)(
          `${(c.baseUrl ?? "https://api.cloudflare.com/client/v4").replace(/\/$/, "")}/accounts/${encodeURIComponent(c.accountId!)}/${path}`,
          { method: "POST", headers, body: JSON.stringify(body), signal },
        ),
        signal,
      );
    }
    if (!response.ok)
      throw new CloudflareAPIError(
        response.status,
        await withAbort(
          response.json().catch(() => null),
          signal,
        ),
      );
    if (input.stream)
      return {
        data: response.body,
        metadata: responseModelMetadata(model, undefined, response.headers),
      };
    const payload = (await withAbort(response.json(), signal)) as Record<
      string,
      unknown
    >;
    if (!payload || typeof payload !== "object")
      throw new Error("Invalid Cloudflare response");
    if (payload.success === false)
      throw new CloudflareAPIError(response.status, payload.errors);
    const data =
      "result" in payload
        ? payload.result
        : "choices" in payload ||
            (c.binding && (Array.isArray(payload) || "data" in payload))
          ? payload
          : undefined;
    if (data === undefined)
      throw new Error("Invalid Cloudflare response: missing result");
    return {
      data,
      metadata: responseModelMetadata(model, data, response.headers),
    };
  }
}
