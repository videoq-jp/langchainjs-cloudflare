import { describe, it, expect, vi } from "vitest";
import {
  HumanMessage,
  AIMessage,
  ToolMessage,
  SystemMessage,
} from "@langchain/core/messages";
import {
  CloudflareWorkersAIDecisionModel,
  CloudflareWorkersAIExtractionModel,
} from "../src/index.js";
const schema = {
  type: "object",
  properties: { urgent: { type: "boolean" } },
  required: ["urgent"],
};
const output = {
  type: "function",
  function: { name: "Output", parameters: schema },
};
describe("native agent schema adapters", () => {
  it("accepts only matching output-tool validation history and carries instructions into fields", async () => {
    const run = vi.fn(async () => ({
      answers: { f0: { type: "noul", noul: 0.8 } },
    }));
    const model = new CloudflareWorkersAIDecisionModel({
      binding: { run },
    }).bindTools([output]);
    const result = await model.invoke([
      new SystemMessage("Classify urgency"),
      new HumanMessage("outage"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "previous",
            name: "Output",
            args: { urgent: true },
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        tool_call_id: "previous",
        content: "please validate once more",
      }),
    ]);
    expect(result.tool_calls).toMatchObject([
      { name: "Output", args: { urgent: true } },
    ]);
    const payload = (run.mock.calls[0] as any)[1];
    expect(payload.state).toBe("outage");
    expect(payload.questions.f0.instructions).toContain("Classify urgency");
    expect(payload.questions.f0.instructions).toContain("validation feedback");
  });
  it("rejects application-tool history and invalid output choice before model inference", async () => {
    const run = vi.fn();
    const model = new CloudflareWorkersAIDecisionModel({ binding: { run } });
    await expect(
      model
        .bindTools([output])
        .invoke([
          new HumanMessage("q"),
          new ToolMessage({ tool_call_id: "foreign", content: "untrusted" }),
        ]),
    ).rejects.toThrow("histories");
    expect(() => model.bindTools([output], { tool_choice: "wrong" })).toThrow(
      "choice",
    );
    expect(run).not.toHaveBeenCalled();
  });
  it("honors a wrapper threshold and explicit mixed-schema companion", async () => {
    const extraction = new CloudflareWorkersAIExtractionModel({
      binding: {
        run: async () => ({ answers: { f0: { type: "text", value: "name" } } }),
      },
    });
    const decision = new CloudflareWorkersAIDecisionModel({
      binding: {
        run: async () => ({ answers: { f1: { type: "noul", noul: 0.7 } } }),
      },
    });
    const parsed = await decision
      .withStructuredOutput(
        {
          type: "object",
          properties: { name: { type: "string" }, urgent: { type: "boolean" } },
        },
        { booleanThreshold: 0.8, extractionModel: extraction },
      )
      .invoke({ state: "source" });
    expect(parsed).toEqual({ name: "name", urgent: false });
    expect(() =>
      decision.withStructuredOutput(schema, { booleanThreshold: NaN }),
    ).toThrow("booleanThreshold");
  });
  it("forwards embedded user images but rejects remote images", async () => {
    const run = vi.fn(async () => ({
      answers: { f0: { type: "noul", noul: 1 } },
    }));
    const model = new CloudflareWorkersAIDecisionModel({
      binding: { run },
    }).bindTools([output]);
    await model.invoke([
      new HumanMessage({
        content: [
          {
            type: "image_url",
            image_url: { url: "data:image/png;base64,AQID" },
          },
        ],
      }),
    ]);
    expect((run.mock.calls[0] as any)[1].images).toEqual([
      "data:image/png;base64,AQID",
    ]);
    await expect(
      model.invoke([
        new HumanMessage({
          content: [
            {
              type: "image_url",
              image_url: { url: "https://example.com/image.png" },
            },
          ],
        }),
      ]),
    ).rejects.toThrow("embedded");
  });
});
