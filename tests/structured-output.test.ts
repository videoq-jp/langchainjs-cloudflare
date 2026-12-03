import { describe, expect, it, vi } from "vitest";
import { ChatCloudflareWorkersAI } from "../src/index.js";
const schema = {
  type: "object",
  properties: { answer: { type: "string" } },
  required: ["answer"],
  additionalProperties: false,
};
describe("structured output", () => {
  it("injects Gemma schema with JSON-only mode and a reasoning budget", async () => {
    const run = vi.fn(async () => ({ response: '{"answer":"yes"}' }));
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/google/gemma-4",
      binding: { run },
    });
    expect(await model.withStructuredOutput(schema).invoke("q")).toEqual({
      answer: "yes",
    });
    expect(run.mock.calls[0][1]).toMatchObject({
      max_tokens: 4096,
      response_format: { type: "json_object" },
      messages: [{ role: "system" }, { role: "user", content: "q" }],
    });
  });
  it("uses native GPT-OSS schema without injecting a prompt", async () => {
    const run = vi.fn(async () => ({ response: '{"answer":"yes"}' }));
    await new ChatCloudflareWorkersAI({
      model: "@cf/openai/gpt-oss-120b",
      binding: { run },
    })
      .withStructuredOutput(schema, { method: "jsonSchema" })
      .invoke("q");
    expect(run.mock.calls[0][1]).toMatchObject({
      response_format: { type: "json_schema", json_schema: schema },
      messages: [{ role: "user", content: "q" }],
    });
  });
  it("validates outputs and supports includeRaw parsing errors", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "model",
      binding: { run: async () => ({ response: '{"answer":42}' }) },
    });
    await expect(
      model.withStructuredOutput(schema, { method: "jsonMode" }).invoke("q"),
    ).rejects.toThrow("validation");
    const result = await model
      .withStructuredOutput(schema, { method: "jsonMode", includeRaw: true })
      .invoke("q");
    expect(result.parsed).toBeNull();
    expect(result.parsing_error).toBeInstanceOf(Error);
    expect(result.raw.content).toBe('{"answer":42}');
  });
  it("forces the named tool on models supporting tool-based output", async () => {
    const run = vi.fn(async () => ({
      tool_calls: [
        {
          id: "x",
          function: { name: "extract", arguments: '{"answer":"yes"}' },
        },
      ],
    }));
    expect(
      await new ChatCloudflareWorkersAI({ model: "unknown", binding: { run } })
        .withStructuredOutput(schema)
        .invoke("q"),
    ).toEqual({ answer: "yes" });
    expect(run.mock.calls[0][1]).toMatchObject({
      tool_choice: { type: "function", function: { name: "extract" } },
    });
  });
  it("does not hide provider errors with includeRaw", async () => {
    const model = new ChatCloudflareWorkersAI({
      model: "unknown",
      maxRetries: 0,
      binding: {
        run: async () => {
          throw new Error("network");
        },
      },
    });
    await expect(
      model.withStructuredOutput(schema, { includeRaw: true }).invoke("q"),
    ).rejects.toThrow("network");
  });
});

describe("Standard Schema interoperability", () => {
  it("uses the standard JSON input schema and runs asynchronous validation", async () => {
    const document = {
      type: "object",
      properties: { answer: { type: "string" } },
      required: ["answer"],
    };
    const schema = {
      "~standard": {
        version: 1,
        vendor: "test",
        jsonSchema: { input: () => document, output: () => document },
        validate: async (value: any) => ({
          value: { answer: value.answer.toUpperCase() },
        }),
      },
    };
    const model = new ChatCloudflareWorkersAI({
      model: "@cf/google/gemma-4",
      binding: { run: async () => ({ response: '{"answer":"yes"}' }) },
    });
    expect(await model.withStructuredOutput(schema).invoke("q")).toEqual({
      answer: "YES",
    });
  });
});
