import { describe, it, expect, vi } from "vitest";
import {
  CloudflareBrowserRunTool,
  CloudflareWorkersAIReranker,
} from "../src/index.js";
describe("mode and default parity", () => {
  it("uses at least two default snapshot formats as required by Browser Run", async () => {
    const quickAction = vi.fn(async () =>
      Response.json({ result: { markdown: "page", screenshot: "encoded" } }),
    );
    await new CloudflareBrowserRunTool({
      mode: "snapshot",
      binding: { quickAction },
    }).invoke("https://example.com");
    expect(quickAction).toHaveBeenCalledWith("snapshot", {
      url: "https://example.com",
      formats: ["markdown", "screenshot"],
    });
  });
  it("maps JSON extraction prompt and schema and formats links", async () => {
    const quickAction = vi.fn(async (action: string) =>
      Response.json({
        result:
          action === "links" ? ["https://a", "https://b"] : { name: "test" },
      }),
    );
    const json = new CloudflareBrowserRunTool({
      mode: "json",
      jsonPrompt: "Extract name",
      jsonResponseFormat: {
        type: "json_schema",
        json_schema: { type: "object" },
      },
      binding: { quickAction },
    });
    expect(JSON.parse(await json.invoke("https://example.com"))).toEqual({
      name: "test",
    });
    expect(quickAction).toHaveBeenCalledWith(
      "json",
      expect.objectContaining({
        prompt: "Extract name",
        response_format: {
          type: "json_schema",
          json_schema: { type: "object" },
        },
      }),
    );
    expect(
      await new CloudflareBrowserRunTool({
        mode: "links",
        binding: { quickAction },
      }).invoke("https://example.com"),
    ).toBe("https://a\nhttps://b");
  });
  it("returns reranker documents by default and allows opting out", async () => {
    const model = new CloudflareWorkersAIReranker({
      binding: { run: async () => ({ response: [{ id: 0, score: 0.9 }] }) },
    });
    expect((await model.rerank("q", ["text"]))[0].text).toBe("text");
    expect(
      (await model.rerank("q", ["text"], { returnDocuments: false }))[0],
    ).not.toHaveProperty("text");
  });
});
