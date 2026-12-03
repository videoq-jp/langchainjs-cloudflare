import { describe, expect, it, vi } from "vitest";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import {
  ChatCloudflareWorkersAI,
  cloudflareMessage,
  getModelBehavior,
} from "../src/index.js";
describe("Workers AI chat", () => {
  it("uses native binding and retains tools and reasoning across turns", async () => {
    const run = vi.fn(async () => ({
      choices: [
        {
          message: {
            content: null,
            reasoning_content: "need lookup",
            tool_calls: [
              {
                id: "call1",
                type: "function",
                function: { name: "lookup", arguments: '{"q":"x"}' },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 3 },
    }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/qwen/qwen3",
      binding: { run },
    });
    const message = await model
      .bindTools([
        {
          type: "function",
          function: {
            name: "lookup",
            parameters: {
              type: "object",
              properties: { q: { type: "string" } },
            },
          },
        },
      ])
      .invoke("question");
    expect(message.tool_calls).toEqual([
      { id: "call1", name: "lookup", args: { q: "x" }, type: "tool_call" },
    ]);
    expect(message.usage_metadata).toMatchObject({
      input_tokens: 10,
      output_tokens: 3,
      total_tokens: 13,
    });
    expect(cloudflareMessage(message)).toMatchObject({
      role: "assistant",
      reasoning_content: "need lookup",
      tool_calls: [{ id: "call1" }],
    });
    expect(
      cloudflareMessage(
        new ToolMessage({ tool_call_id: "call1", content: "found" }),
      ),
    ).toMatchObject({ role: "tool", tool_call_id: "call1" });
  });
  it("normalizes schema shape and model-specific unsupported parameters", async () => {
    const run = vi.fn(async () => ({ response: '{"ok":true}' }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/mistral/model",
      binding: { run },
      modelKwargs: { repetition_penalty: 1.1 },
    });
    await model.invoke("q", {
      tool_choice: "required",
      response_format: {
        type: "json_schema",
        json_schema: { name: "answer", schema: { type: "object" } },
      },
    });
    expect(run.mock.calls[0][1]).toMatchObject({
      guided_json: { type: "object" },
    });
    expect(run.mock.calls[0][1]).not.toHaveProperty("tool_choice");
  });
  it("preserves invalid tool JSON for LangChain recovery", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      binding: {
        run: async () => ({
          tool_calls: [
            { id: "bad", function: { name: "lookup", arguments: "{" } },
          ],
        }),
      },
    });
    expect((await model.invoke("q")).invalid_tool_calls).toMatchObject([
      { id: "bad", name: "lookup" },
    ]);
  });
  it("parses split SSE frames, tools and aggregate usage without double counting", async () => {
    const wire =
      [
        {
          choices: [{ delta: { content: "日" } }],
          usage: { prompt_tokens: 2, completion_tokens: 1 },
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "t",
                    function: { name: "lookup", arguments: '{"q":' },
                  },
                ],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '"x"}' } }],
              },
              finish_reason: "tool_calls",
            },
          ],
        },
        {
          response: "",
          usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 },
        },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`)
        .join("") + "data: [DONE]\n\n";
    const bytes = new TextEncoder().encode(wire);
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7)
          controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    });
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      binding: { run: async () => stream },
    });
    let merged: AIMessage | undefined;
    for await (const chunk of await model.stream([new HumanMessage("q")]))
      merged = merged ? (merged as any).concat(chunk) : chunk;
    expect(merged?.content).toBe("日");
    expect(merged?.tool_calls).toMatchObject([
      { id: "t", name: "lookup", args: { q: "x" } },
    ]);
    expect(merged?.usage_metadata?.total_tokens).toBe(6);
  });
  it("does not family-match dynamic gateway route names", () => {
    expect(
      getModelBehavior("dynamic/mistral-backup").unsupportedParams,
    ).toEqual([]);
    expect(getModelBehavior("@cf/zai/glm-5.3").unsupportedParams).toEqual([]);
    expect(
      getModelBehavior("@cf/zai/glm-4.7-flash").unsupportedParams,
    ).toContain("max_tokens");
  });
  it("rejects refusals", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      maxRetries: 0,
      binding: {
        run: async () => ({ choices: [{ message: { refusal: "refused" } }] }),
      },
    });
    await expect(model.invoke("q")).rejects.toThrow("refused");
  });
});
