import { describe, it, expect, vi } from "vitest";
import {
  CloudflareWorkersAIDecisionModel,
  CloudflareWorkersAIExtractionModel,
  compileNativeSchema,
} from "../src/index.js";
describe("native Clef and Clairic APIs", () => {
  it("uses native selectors and binding options and preserves raw probabilities", async () => {
    const run = vi.fn(async () => ({
      model: "clef-flash",
      answers: { urgent: { type: "noul", noul: 0.9 } },
      usage: { input_tokens: 1 },
    }));
    const model = new CloudflareWorkersAIDecisionModel({
      model: "@cf/cloudflare/clef-flash",
      binding: { run },
      rejectIfBusy: true,
    });
    const result = await model.evaluate({
      state: "outage",
      questions: { urgent: { type: "noul" } },
    });
    expect(result.answers.urgent.noul).toBe(0.9);
    expect(run).toHaveBeenCalledWith(
      "@cf/cloudflare/clef-flash",
      {
        model: "clef-flash",
        state: "outage",
        questions: { urgent: { type: "noul" } },
      },
      expect.objectContaining({ rejectIfBusy: true }),
    );
    await expect(
      model.evaluate({
        state: "x",
        questions: {},
        audio: ["data:audio/wav;base64,AQID"],
      }),
    ).rejects.toThrow("omni");
  });
  it("compiles nested mixed schemas and validates exact stage answer IDs", async () => {
    const schema = {
      type: "object",
      properties: {
        invoice: {
          type: "object",
          properties: {
            total: { type: "number" },
            urgent: { type: "boolean" },
            category: { type: "string", enum: ["a", "b"] },
          },
          required: ["total", "urgent", "category"],
        },
      },
      required: ["invoice"],
    };
    const extraction = new CloudflareWorkersAIExtractionModel({
      binding: {
        run: async () => ({
          answers: { f0: { type: "number", value: 100 } },
          usage: { input_tokens: 2, output_tokens: 1 },
        }),
      },
    });
    const decision = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({
          answers: {
            f1: { type: "noul", noul: 0.5 },
            f2: { type: "choice", choice: "c1" },
          },
        }),
      },
      extractionModel: extraction,
    });
    expect(
      await decision.withStructuredOutput(schema).invoke("invoice"),
    ).toEqual({ invoice: { total: 100, urgent: false, category: "b" } });
  });
  it("requires companion models and rejects unsupported schemas before inference", () => {
    const run = vi.fn();
    const model = new CloudflareWorkersAIDecisionModel({ binding: { run } });
    expect(() =>
      model.withStructuredOutput({
        type: "object",
        properties: { text: { type: "string" } },
      }),
    ).toThrow("extractionModel");
    expect(() =>
      compileNativeSchema({
        type: "object",
        properties: { objects: { type: "array", items: { type: "object" } } },
      }),
    ).toThrow("plain strings");
    expect(() =>
      compileNativeSchema({
        type: "object",
        properties: { self: { $ref: "#/$defs/Self" } },
        $defs: {
          Self: {
            type: "object",
            properties: { self: { $ref: "#/$defs/Self" } },
          },
        },
      }),
    ).toThrow("recursive");
    expect(run).not.toHaveBeenCalled();
  });
  it("keeps missing native values and captures validation failures with raw output", async () => {
    const model = new CloudflareWorkersAIExtractionModel({
      binding: {
        run: async () => ({ answers: { f0: { type: "text", value: null } } }),
      },
    });
    const schema = {
      type: "object",
      properties: { name: { type: "string", default: "default" } },
      required: ["name"],
    };
    const result = await model
      .withStructuredOutput(schema, { includeRaw: true })
      .invoke("no name");
    expect(result.parsed).toBeNull();
    expect(result.parsing_error).toBeInstanceOf(Error);
    expect(result.raw.extraction.answers.f0.value).toBeNull();
  });
  it("supports nullable booleans as choices including absence", async () => {
    const model = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({
          answers: { f0: { type: "choice", choice: "c2" } },
        }),
      },
    });
    expect(
      await model
        .withStructuredOutput({
          type: "object",
          properties: {
            flag: { anyOf: [{ type: "boolean" }, { type: "null" }] },
          },
          required: ["flag"],
        })
        .invoke("unknown"),
    ).toEqual({ flag: null });
  });
  it("implements schema-bound chat and reports native usage", async () => {
    const model = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({
          answers: { f0: { type: "noul", noul: 0.8 } },
          usage: { input_tokens: 3, output_tokens: 2 },
        }),
      },
    });
    const result = await model.invoke("urgent", {
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "answer",
          schema: {
            type: "object",
            properties: { urgent: { type: "boolean" } },
            required: ["urgent"],
          },
        },
      },
    });
    expect(JSON.parse(result.content as string)).toEqual({ urgent: true });
    expect(result.usage_metadata?.total_tokens).toBe(5);
    await expect(model.invoke("urgent")).rejects.toThrow("schema");
  });
  it("does not catch network failures as parsing errors", async () => {
    const model = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => {
          throw new Error("network");
        },
      },
    });
    await expect(
      model
        .withStructuredOutput(
          { type: "object", properties: { urgent: { type: "boolean" } } },
          { includeRaw: true },
        )
        .invoke("urgent"),
    ).rejects.toThrow("network");
  });
});
