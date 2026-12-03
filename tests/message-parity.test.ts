import { describe, it, expect, vi } from "vitest";
import {
  ChatMessage,
  FunctionMessage,
  AIMessage,
  HumanMessage,
} from "@langchain/core/messages";
import {
  ChatCloudflareWorkersAI,
  CloudflareWorkersAIDecisionModel,
  CloudflareWorkersAIExtractionModel,
  cloudflareMessage,
} from "../src/index.js";
describe("message and native raw result contracts", () => {
  it("preserves custom roles, function messages and extra provider fields", () => {
    expect(
      cloudflareMessage(
        new ChatMessage({ role: "developer", content: "instructions" }),
      ),
    ).toMatchObject({ role: "developer", content: "instructions" });
    expect(
      cloudflareMessage(
        new FunctionMessage({ name: "legacy", content: "result" }),
      ),
    ).toMatchObject({ role: "function", name: "legacy", content: "result" });
    expect(
      cloudflareMessage(
        new AIMessage({
          content: "answer",
          additional_kwargs: {
            reasoning_content: "thought",
            provider_field: 123,
          },
        }),
      ),
    ).toMatchObject({ provider_field: 123, reasoning_content: "thought" });
  });
  it("keeps legacy function calls compatible with non-Llama message replay", async () => {
    const run = vi.fn(async () => ({ response: "answer" }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/qwen/qwen3",
      binding: { run },
    });
    await model.invoke([
      new AIMessage({
        content: "preamble",
        additional_kwargs: {
          function_call: { name: "lookup", arguments: "{}" },
        },
      }),
      new FunctionMessage({ name: "lookup", content: "found" }),
    ]);
    expect((run.mock.calls[0] as any)[1].messages[0]).toMatchObject({
      content: "",
      function_call: { name: "lookup", arguments: "{}" },
    });
  });
  it("keeps developer instructions separate from native source facts", async () => {
    const run = vi.fn(async () => ({
      answers: { f0: { type: "noul", noul: 0.9 } },
    }));
    const model = new CloudflareWorkersAIDecisionModel({ binding: { run } });
    await model.invoke(
      [
        new ChatMessage({ role: "developer", content: "Classify urgency" }),
        new HumanMessage("source facts"),
      ],
      {
        response_format: {
          type: "json_schema",
          json_schema: {
            schema: {
              type: "object",
              properties: { urgent: { type: "boolean" } },
            },
          },
        },
      },
    );
    expect((run.mock.calls[0] as any)[1].state).toBe("source facts");
    expect((run.mock.calls[0] as any)[1].questions.f0.instructions).toContain(
      "Classify urgency",
    );
  });
  it("preserves extraction evidence, confidence and repeated spans without mutation", async () => {
    const result = {
      model: "clairic",
      answers: {
        companies: {
          type: "list",
          value: ["Acme"],
          spans: [
            [0, 4],
            [5, 9],
          ],
          confidence: 0.9,
        },
      },
      truncated: false,
      usage: { input_tokens: 10, output_tokens: 0 },
      metadata: { source: "test" },
    };
    const original = structuredClone(result);
    const model = new CloudflareWorkersAIExtractionModel({
      binding: { run: async () => result },
    });
    expect(
      await model.extract({
        state: "Acme Acme",
        fields: { companies: { type: "list", items: "text" } },
      }),
    ).toEqual(original);
    expect(result).toEqual(original);
  });
});
