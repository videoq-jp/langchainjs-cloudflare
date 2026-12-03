import { describe, it, expect } from "vitest";
import { upstreamIssue } from "../scripts/upstream-policy.js";
describe("upstream report policy", () => {
  const current = "a".repeat(40),
    latest = "b".repeat(40),
    url =
      "https://github.com/videoq-jp/langchainjs-cloudflare/actions/runs/123";
  it("formats a review checklist without executing report text", () => {
    const issue = upstreamIssue(
      current,
      latest,
      "$(not-a-command)\n```data```",
      url,
    );
    expect(issue.title).toContain("aaaaaaa → bbbbbbb");
    expect(issue.body).toContain("$(not-a-command)");
    expect(issue.body).toContain("~~~data~~~");
  });
  it("rejects malformed identity and oversized reports", () => {
    expect(() => upstreamIssue("bad", latest, "", url)).toThrow("commit");
    expect(() =>
      upstreamIssue(current, latest, "x".repeat(50001), url),
    ).toThrow("50 KB");
  });
});
