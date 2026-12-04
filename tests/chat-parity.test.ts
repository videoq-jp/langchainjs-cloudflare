import { describe, it, expect, vi } from "vitest";
import { AIMessageChunk, AIMessage } from "@langchain/core/messages";
import { ChatCloudflareWorkersAI, cloudflareMessage } from "../src/index.js";
function sse(events: unknown[]): Response {
  return new Response(
    events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join("") +
      "data: [DONE]\n\n",
  );
}
async function collect(
  model: ChatCloudflareWorkersAI,
): Promise<AIMessageChunk> {
  let result: AIMessageChunk | undefined;
  for await (const chunk of await model.stream("q"))
    result = result ? result.concat(chunk) : chunk;
  return result!;
}
describe("upstream chat parity regressions", () => {
  it("routes dynamic models through chat completions and retains resolved identity", async () => {
    const request = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: "yes" }, finish_reason: "stop" }],
        model: "@cf/qwen/qwen3",
      }),
    );
    const model = new ChatCloudflareWorkersAI({
      model: "dynamic/mistral-backup",
      endpointFormat: "openai_compatible",
      accountId: "acct",
      apiToken: "token",
      aiGateway: "gateway",
      sessionId: "session",
      aigRequestTimeout: 123,
      fetch: request,
    });
    const answer = await model.invoke("q");
    expect(answer.response_metadata).toMatchObject({
      requested_model: "dynamic/mistral-backup",
      model_name: "@cf/qwen/qwen3",
    });
    const [url, init] = request.mock.calls[0] as any;
    expect(url).toContain("/ai/v1/chat/completions");
    expect(JSON.parse(init.body)).toMatchObject({
      model: "dynamic/mistral-backup",
      messages: [{ role: "user", content: "q" }],
    });
    expect(init.headers).toMatchObject({
      "cf-aig-gateway-id": "gateway",
      "x-session-affinity": "session",
      "cf-aig-request-timeout": "123",
    });
  });
  it("validates router candidates and propagates routing headers from REST", async () => {
    const request = vi.fn(async () =>
      Response.json(
        { choices: [{ message: { content: "answer" } }] },
        {
          headers: {
            "cf-aig-routed-model": "@cf/meta/llama",
            "cf-aig-routing-reason": "cheaper",
            "cf-aig-request-id": "req",
          },
        },
      ),
    );
    const model = new ChatCloudflareWorkersAI({
      model: "cloudflare/auto",
      endpointFormat: "openai_compatible",
      accountId: "acct",
      apiToken: "token",
      aiGateway: "gateway",
      aigAllowedModels: ["@cf/meta/llama"],
      aigSessionId: "conversation",
      aigTurnId: "turn",
      aigNoSessionAffinity: true,
      fetch: request,
    });
    expect((await model.invoke("q")).response_metadata).toMatchObject({
      model_name: "@cf/meta/llama",
      requested_model: "cloudflare/auto",
      ai_gateway: { routing_reason: "cheaper", request_id: "req" },
    });
    expect((request.mock.calls[0] as any)[1].headers).toMatchObject({
      "cf-aig-allowed-models": "@cf/meta/llama",
      "cf-aig-session-id": "conversation",
      "cf-aig-turn-id": "turn",
      "cf-aig-no-session-affinity": "true",
    });
    expect(
      () =>
        new ChatCloudflareWorkersAI({
          model: "cloudflare/auto",
          binding: { run: vi.fn() },
        }),
    ).toThrow("Auto Router");
    expect(
      () =>
        new ChatCloudflareWorkersAI({
          model: "dynamic/route",
          accountId: "a",
          apiToken: "t",
        }),
    ).toThrow("openai_compatible");
    expect(
      () =>
        new ChatCloudflareWorkersAI({
          model: "model",
          binding: { run: vi.fn() },
          aigTurnId: "t",
        }),
    ).toThrow("session");
  });
  it("reads Auto Router raw binding responses and passes headers in options", async () => {
    const run = vi.fn(async () =>
      Response.json(
        { result: { response: "answer" } },
        { headers: { "cf-aig-routed-model": "@cf/meta/llama" } },
      ),
    );
    const model = new ChatCloudflareWorkersAI({
      model: "cloudflare/auto",
      binding: { run },
      aiGateway: "gateway",
      aigAllowedModels: ["@cf/meta/llama"],
      sessionId: "s",
    });
    expect((await model.invoke("q")).response_metadata.model_name).toBe(
      "@cf/meta/llama",
    );
    expect(run).toHaveBeenCalledWith(
      "cloudflare/auto",
      expect.anything(),
      expect.objectContaining({
        returnRawResponse: true,
        gateway: { id: "gateway" },
        extraHeaders: {
          "x-session-affinity": "s",
          "cf-aig-allowed-models": "@cf/meta/llama",
        },
      }),
    );
  });
  it("keeps route model identity unknown when the provider did not report a model", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "dynamic/route",
      binding: { run: async () => ({ response: "answer" }) },
    });
    expect((await model.invoke("q")).response_metadata).toMatchObject({
      model_name: null,
      requested_model: "dynamic/route",
    });
  });
  it("exposes reasoning blocks and restores provider reasoning fields for replay", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "unknown",
      binding: {
        run: async () => ({
          choices: [
            { message: { content: "answer", reasoning_content: "think" } },
          ],
        }),
      },
    });
    const answer = await model.invoke("q");
    expect(answer.content).toEqual([
      { type: "thinking", thinking: "think" },
      { type: "text", text: "answer" },
    ]);
    expect(cloudflareMessage(answer)).toMatchObject({
      content: "answer",
      reasoning_content: "think",
    });
    expect(
      cloudflareMessage(
        new AIMessage({
          content: [
            { type: "thinking", thinking: "thought" },
            { type: "text", text: "text" },
          ],
        }),
      ),
    ).toMatchObject({ content: "text", reasoning_content: "thought" });
  });
  it.each([
    ["message", AIMessage],
    ["chunk", AIMessageChunk],
  ] as const)(
    "replays standard tool content blocks as native tool_calls (%s)",
    async (_kind, Message) => {
      const original = new Message({
        tool_calls: [
          { type: "tool_call", id: "call-1", name: "lookup", args: { q: "x" } },
        ],
        contentBlocks: [
          { type: "text", text: "Looking up" },
          { type: "tool_call", id: "call-1", name: "lookup", args: { q: "x" } },
        ],
        response_metadata: { output_version: "v1" },
      });
      const converted = cloudflareMessage(original);
      expect(converted).toMatchObject({
        role: "assistant",
        content: "Looking up",
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "lookup", arguments: '{"q":"x"}' },
          },
        ],
      });
      expect(original.content).toHaveLength(2);
      const run = vi.fn(
        async (_model: string, _input: Record<string, unknown>) => ({
          response: "done",
        }),
      );
      await new ChatCloudflareWorkersAI({
        model: "@cf/google/gemma",
        binding: { run },
      }).invoke([original]);
      expect(run.mock.calls[0]?.[1].messages).toEqual([converted]);
      expect(
        cloudflareMessage(
          new Message({
            contentBlocks: [
              {
                type: "tool_call",
                id: "call-1",
                name: "lookup",
                args: { q: "x" },
              },
            ],
            response_metadata: { output_version: "v1" },
          }),
        ).content,
      ).toBe("");
    },
  );
  it("extracts inline tool declarations and emulates forced tools only when unambiguous", async () => {
    const inline = new ChatCloudflareWorkersAI({
      model: "model",
      binding: {
        run: async () => ({
          response: '{"name":"lookup","arguments":{"q":"x"}}',
        }),
      },
    });
    expect((await inline.invoke("q")).tool_calls).toMatchObject([
      { name: "lookup", args: { q: "x" } },
    ]);
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/ibm/inkling",
      binding: {
        run: async () => ({ response: '```json\n[{"answer":"yes"}]\n```' }),
      },
    });
    const tools = [
      {
        type: "function",
        function: { name: "output", parameters: { type: "object" } },
      },
    ];
    expect(
      (await model.bindTools(tools, { tool_choice: "required" }).invoke("q"))
        .tool_calls,
    ).toMatchObject([{ name: "output", args: { answer: "yes" } }]);
    expect(
      (await model.bindTools(tools, { tool_choice: "auto" }).invoke("q"))
        .tool_calls,
    ).toEqual([]);
  });
  it("aggregates legacy stream deltas once and does not concatenate fixed metadata", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      binding: {
        run: async () =>
          sse([
            {
              response: "a",
              usage: { prompt_tokens: 2, completion_tokens: 1 },
            },
            {
              response: "b",
              usage: { prompt_tokens: 0, completion_tokens: 1 },
            },
          ]),
      },
    });
    const answer = await collect(model);
    expect(answer.content).toBe("ab");
    expect(answer.usage_metadata).toMatchObject({
      input_tokens: 2,
      output_tokens: 2,
      total_tokens: 4,
    });
    expect(answer.response_metadata.model_name).toBe("model");
  });
  it("prefers final native aggregate usage and supports OpenAI-compatible streams", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "dynamic/route",
      endpointFormat: "openai_compatible",
      accountId: "a",
      apiToken: "t",
      fetch: async () =>
        sse([
          { model: "@cf/qwen/qwen3", choices: [{ delta: { content: "a" } }] },
          {
            model: "@cf/qwen/qwen3",
            choices: [],
            usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
          },
        ]),
    });
    const answer = await collect(model);
    expect(answer.content).toBe("a");
    expect(answer.usage_metadata?.total_tokens).toBe(4);
    expect(answer.response_metadata.model_name).toBe("@cf/qwen/qwen3");
  });
});
