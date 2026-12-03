import { describe, it, expect, vi } from "vitest";
import {
  CloudflareBrowserRunLoader,
  CloudflareBrowserRunTool,
} from "../src/index.js";
describe("Browser Run", () => {
  it("loads native markdown and maps navigation options", async () => {
    const quickAction = vi.fn(async () =>
      Response.json({ success: true, result: "# Title" }),
    );
    const loader = new CloudflareBrowserRunLoader({
      binding: { quickAction },
      urls: ["https://example.com"],
      gotoOptions: { waitUntil: "networkidle0" },
      extraHeaders: { "x-test": "yes" },
    });
    expect((await loader.load())[0]).toMatchObject({
      pageContent: "# Title",
      metadata: { source: "https://example.com", mode: "markdown" },
    });
    expect(quickAction).toHaveBeenCalledWith("markdown", {
      url: "https://example.com",
      gotoOptions: { waitUntil: "networkidle0" },
      setExtraHTTPHeaders: { "x-test": "yes" },
    });
  });
  it("maps selector groups and suppresses empty scrape results", async () => {
    const loader = new CloudflareBrowserRunLoader({
      binding: {
        quickAction: async () =>
          Response.json({
            result: [
              { selector: "h1", results: [{ text: "a" }, { text: "b" }] },
              { selector: "empty", results: [] },
            ],
          }),
      },
      urls: ["https://example.com"],
      mode: "scrape",
    });
    expect(
      (await loader.load()).map((document) => [
        document.pageContent,
        document.metadata.selector,
      ]),
    ).toEqual([["a\nb", "h1"]]);
  });
  it("rejects unsuccessful envelopes and unsupported binding modes", async () => {
    const binding = {
      quickAction: async () =>
        Response.json({ success: false, errors: ["bad"] }),
    };
    await expect(
      new CloudflareBrowserRunLoader({
        binding,
        urls: ["https://example.com"],
      }).load(),
    ).rejects.toThrow("Cloudflare request failed");
    expect(
      () =>
        new CloudflareBrowserRunLoader({ binding, urls: [], mode: "crawl" }),
    ).toThrow("REST");
    expect(
      () => new CloudflareBrowserRunTool({ binding, browser: "kitesurf" }),
    ).toThrow("REST");
  });
  it("encodes binary tools and rejects HTML error documents", async () => {
    const tool = new CloudflareBrowserRunTool({
      mode: "pdf",
      binding: {
        quickAction: async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "application/pdf" },
          }),
      },
    });
    expect(await tool.invoke("https://example.com")).toBe("AQID");
    const bad = new CloudflareBrowserRunTool({
      mode: "screenshot",
      binding: {
        quickAction: async () =>
          new Response("error", { headers: { "content-type": "text/html" } }),
      },
    });
    await expect(bad.invoke("https://example.com")).rejects.toThrow("binary");
  });
  it("formats links and maps accessibilityTree options", async () => {
    const quickAction = vi.fn(async () =>
      Response.json({ result: { role: "document" } }),
    );
    const tool = new CloudflareBrowserRunTool({
      mode: "accessibilityTree",
      accessibilityTreeInterestingOnly: false,
      accessibilityTreeRoot: "#root",
      binding: { quickAction },
    });
    expect(JSON.parse(await tool.invoke("https://example.com"))).toEqual({
      role: "document",
    });
    expect(quickAction).toHaveBeenCalledWith("accessibilityTree", {
      url: "https://example.com",
      interestingOnly: false,
      root: "#root",
    });
  });
  it("polls crawl jobs and walks pages without leaking browser query into job paths", async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ result: "job" });
      const read = fetcher.mock.calls.filter(
        ([, request]) => request?.method === "GET",
      ).length;
      if (read === 1) return Response.json({ result: { status: "completed" } });
      if (read === 2)
        return Response.json({
          result: {
            records: [
              {
                status: "completed",
                url: "https://example.com/a",
                markdown: "a",
              },
            ],
            cursor: 1,
          },
        });
      return Response.json({
        result: {
          records: [
            { status: "completed", html: "<p>b</p>" },
            { status: "errored", markdown: "ignore" },
          ],
        },
      });
    });
    const loader = new CloudflareBrowserRunLoader({
      urls: ["https://example.com"],
      mode: "crawl",
      browser: "kitesurf",
      accountId: "acct",
      apiToken: "token",
      fetch: fetcher,
    });
    expect(
      (await loader.load()).map((document) => document.pageContent),
    ).toEqual(["a", "<p>b</p>"]);
    expect(fetcher.mock.calls[0][0]).toContain("/crawl?browser=kitesurf");
    expect(fetcher.mock.calls[1][0]).toMatch(/\/crawl\/job$/);
    expect(fetcher.mock.calls[3][0]).toMatch(/\/crawl\/job\?cursor=1$/);
  });
});
