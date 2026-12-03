import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { getModelBehavior, compileNativeSchema } from "../src/index.js";
const fixtures = JSON.parse(
  readFileSync(
    new URL("./fixtures/upstream-contracts.json", import.meta.url),
    "utf8",
  ),
);
describe("differential contracts generated from pinned Python definitions", () => {
  it("pins generated fixtures to the checked-out upstream", () => {
    expect(
      execFileSync(
        "git",
        ["-C", "upstream/langchain-cloudflare", "rev-parse", "HEAD"],
        { encoding: "utf8" },
      ).trim(),
    ).toBe(fixtures.upstreamCommit);
  });
  for (const { model, behavior } of fixtures.modelBehaviors)
    it("matches Python model behavior: " + model, () => {
      const actual = getModelBehavior(model);
      expect(actual).toEqual({
        embedToolCallsInContent: behavior.embed_tool_calls_in_content,
        unsupportedParams: behavior.unsupported_params,
        supportsReasoningContent: behavior.supports_reasoning_content,
        useJsonObjectForStructuredOutput:
          behavior.use_json_object_for_structured_output,
        jsonSchemaMode: behavior.json_schema_mode,
        responseFormatParam: behavior.response_format_param,
      });
    });
  for (const [index, contract] of fixtures.nativeSchemas.entries())
    it("matches Python native schema compilation " + index, () => {
      if (contract.error)
        expect(() => compileNativeSchema(contract.schema)).toThrow();
      else
        expect(
          compileNativeSchema(contract.schema).map((field) => ({
            ...field,
            choices: field.choices ?? null,
          })),
        ).toEqual(contract.fields);
    });
});
