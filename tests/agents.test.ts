import { describe, it, expect, vi } from "vitest";
import { createAgent, providerStrategy, toolStrategy, tool } from "langchain";
import { z } from "zod";
import { inspect } from "node:util";
import {
  ChatCloudflareWorkersAI,
  CloudflareWorkersAIDecisionModel,
  CloudflareWorkersAIExtractionModel,
} from "../src/index.js";
describe("LangChain agent interoperability", () => {
  it("uses Workers AI directly for a tool loop and provider structured response", async () => {
    const run = vi.fn(async (_model: string, input: any) =>
      input.messages.some((message: any) => message.role === "tool")
        ? {
            choices: [
              {
                message: { content: '{"answer":"found"}' },
                finish_reason: "stop",
              },
            ],
          }
        : {
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "lookup",
                      type: "function",
                      function: { name: "lookup", arguments: '{"query":"q"}' },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          },
    );
    const lookup = tool(async () => "evidence", {
      name: "lookup",
      description: "Find evidence",
      schema: z.object({ query: z.string() }),
    });
    const agent = createAgent({
      model: new ChatCloudflareWorkersAI({
        model: "@cf/google/gemma-4",
        binding: { run },
        maxRetries: 0,
      }),
      tools: [lookup],
      responseFormat: providerStrategy(z.object({ answer: z.string() })),
    });
    expect(
      (await agent.invoke({ messages: [{ role: "user", content: "q" }] }))
        .structuredResponse,
    ).toEqual({ answer: "found" });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("runs a native decision agent with explicit provider strategy", async () => {
    const model = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({ answers: { f0: { type: "noul", noul: 0.9 } } }),
      },
    });
    const agent = createAgent({
      model,
      tools: [],
      responseFormat: providerStrategy({
        schema: z.object({ urgent: z.boolean() }),
        strict: false,
      }),
    });
    expect(
      (await agent.invoke({ messages: [{ role: "user", content: "outage" }] }))
        .structuredResponse,
    ).toEqual({ urgent: true });
  });
  it("validates Zod output and avoids exposing credentials in serialization and inspection", async () => {
    const run = vi.fn(async () => ({ response: '{"answer":"yes"}' }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/google/gemma-4",
      binding: { run },
      apiToken: "test-sentinel-secret",
    });
    expect(
      await model
        .withStructuredOutput(z.object({ answer: z.string().min(2) }))
        .invoke("q"),
    ).toEqual({ answer: "yes" });
    expect(inspect(model)).not.toContain("test-sentinel-secret");
    expect(JSON.stringify(model)).not.toContain("test-sentinel-secret");
    const native = new CloudflareWorkersAIExtractionModel({
      accountId: "a",
      apiToken: "test-sentinel-secret",
    });
    expect(inspect(native)).not.toContain("test-sentinel-secret");
    expect(JSON.stringify(native)).not.toContain("test-sentinel-secret");
  });
  it("merges schema instructions into the existing system message", async () => {
    const run = vi.fn(async () => ({ response: '{"answer":"yes"}' }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/google/gemma-4",
      binding: { run },
    });
    await model.withStructuredOutput(z.object({ answer: z.string() })).invoke([
      { role: "system", content: "Be concise" },
      { role: "user", content: "q" },
    ]);
    const input = (run.mock.calls[0] as any)[1];
    expect(input.messages).toHaveLength(2);
    expect(input.messages[0].content).toContain("Be concise");
    expect(input.messages[0].content).toContain("Return only valid JSON");
  });
  it("runs native tool-strategy output without executable application tools", async () => {
    const model = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({ answers: { f0: { type: "noul", noul: 0.9 } } }),
      },
    });
    const agent = createAgent({
      model,
      tools: [],
      responseFormat: toolStrategy(z.object({ urgent: z.boolean() })),
    });
    expect(
      (await agent.invoke({ messages: [{ role: "user", content: "outage" }] }))
        .structuredResponse,
    ).toEqual({ urgent: true });
  });
  it("applies Zod string transformations after JSON validation", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/google/gemma-4",
      binding: { run: async () => ({ response: '{"answer":" YES "}' }) },
    });
    expect(
      await model
        .withStructuredOutput(
          z.object({ answer: z.string().trim().toLowerCase() }),
        )
        .invoke("q"),
    ).toEqual({ answer: "yes" });
  });
});
